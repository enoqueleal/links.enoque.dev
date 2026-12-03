// Lambda de administração (Node.js 22, AWS SDK v3 já incluído no runtime).
// Rotas (Function URL):
//   GET  /ping          → valida o token
//   POST /save          → { data } grava data/links.json, invalida o cache e liga/desliga a coleta
//   POST /avatar        → { data: base64 } grava avatars/<id>.<ext> e devolve { path }
//   GET  /stats?days=30 → métricas agregadas (days=0 → todo o período)
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { DynamoDBClient, QueryCommand } from "@aws-sdk/client-dynamodb";
import {
  LambdaClient, PutFunctionConcurrencyCommand, DeleteFunctionConcurrencyCommand, GetFunctionConcurrencyCommand,
} from "@aws-sdk/client-lambda";
import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { validateData, detectImage, ValidationError } from "./validate.mjs";

const s3 = new S3Client({});
const cf = new CloudFrontClient({});
const ddb = new DynamoDBClient({});
const lambda = new LambdaClient({});
const { BUCKET, DISTRIBUTION_ID, ADMIN_TOKEN_HASH, TABLE, TRACK_FUNCTION, TZ_NAME = "America/Sao_Paulo" } = process.env;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  body: JSON.stringify(body),
});

function authorized(event) {
  const header = event.headers?.authorization || "";
  const m = header.match(/^Bearer (.{16,200})$/);
  if (!m || !/^[0-9a-f]{64}$/i.test(ADMIN_TOKEN_HASH || "")) return false;
  const got = createHash("sha256").update(m[1]).digest();
  return timingSafeEqual(got, Buffer.from(ADMIN_TOKEN_HASH, "hex"));
}

async function invalidate(paths) {
  await cf.send(new CreateInvalidationCommand({
    DistributionId: DISTRIBUTION_ID,
    InvalidationBatch: { CallerReference: `admin-${Date.now()}`, Paths: { Quantity: paths.length, Items: paths } },
  }));
}

// Desligar = concorrência reservada 0: a Lambda de coleta nem chega a executar (sem custo de execução).
async function setCollector(enabled) {
  if (!TRACK_FUNCTION) return;
  if (enabled) {
    try { await lambda.send(new DeleteFunctionConcurrencyCommand({ FunctionName: TRACK_FUNCTION })); }
    catch (e) { if (e.name !== "ResourceNotFoundException") throw e; }
  } else {
    await lambda.send(new PutFunctionConcurrencyCommand({ FunctionName: TRACK_FUNCTION, ReservedConcurrentExecutions: 0 }));
  }
}

async function collectorRunning() {
  if (!TRACK_FUNCTION) return null;
  const r = await lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: TRACK_FUNCTION }));
  return r.ReservedConcurrentExecutions !== 0;
}

const dayKey = (d) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ_NAME, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const num = (item, k) => Number(item[k]?.N || 0);

async function stats(days) {
  const today = dayKey(new Date());
  const from = days > 0 ? dayKey(new Date(Date.now() - (days - 1) * 86400000)) : "0000-00-00";

  const items = [];
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "pk = :s AND sk BETWEEN :a AND :b",
      ExpressionAttributeValues: { ":s": { S: "s" }, ":a": { S: from }, ":b": { S: `${today}#~` } },
      ExclusiveStartKey,
    }));
    items.push(...(r.Items || []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  const daily = {}, links = {}, dims = { src: {}, country: {}, device: {}, os: {} };
  const totals = { views: 0, uniqueViews: 0, clicks: 0, uniqueClicks: 0 };
  for (const it of items) {
    const [day, kind, ...rest] = it.sk.S.split("#");
    const key = rest.join("#");
    if (kind === "total") {
      const d = (daily[day] = { views: num(it, "views"), uniqueViews: num(it, "uniqueViews"), clicks: num(it, "clicks"), uniqueClicks: num(it, "uniqueClicks") });
      for (const k in totals) totals[k] += d[k];
    } else if (kind === "link") {
      const l = (links[key] ||= { id: key, clicks: 0, uniqueClicks: 0 });
      l.clicks += num(it, "clicks"); l.uniqueClicks += num(it, "uniqueClicks");
      l.title = it.title?.S || l.title; l.url = it.url?.S || l.url; l.kind = it.kind?.S || l.kind; // itens vêm em ordem de data: fica o mais recente
    } else if (dims[kind]) {
      const d = (dims[kind][key] ||= { key, views: 0, clicks: 0 });
      d.views += num(it, "views"); d.clicks += num(it, "clicks");
    }
  }

  // Série diária completa (dias sem visita = 0)
  const start = days > 0 ? from : Object.keys(daily).sort()[0] || today;
  const series = [];
  for (let t = Date.parse(start + "T12:00:00Z"); ; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > today || series.length > 3660) break;
    series.push({ day: d, ...(daily[d] || { views: 0, uniqueViews: 0, clicks: 0, uniqueClicks: 0 }) });
  }

  const sortBy = (arr, k) => arr.sort((a, b) => b[k] - a[k]);
  return {
    from: start, to: today, totals, daily: series,
    links: sortBy(Object.values(links), "clicks"),
    sources: sortBy(Object.values(dims.src), "views"),
    countries: sortBy(Object.values(dims.country), "views"),
    devices: sortBy(Object.values(dims.device), "views"),
    os: sortBy(Object.values(dims.os), "views"),
    collectorRunning: await collectorRunning().catch(() => null),
  };
}

export const handler = async (event) => {
  const method = event.requestContext?.http?.method;
  const path = event.rawPath || "/";

  if (!authorized(event)) {
    await new Promise((r) => setTimeout(r, 400)); // atrasa tentativas de adivinhar o token
    return json(401, { error: "Não autorizado" });
  }

  let body = {};
  if (event.body) {
    try {
      body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body);
    } catch {
      return json(400, { error: "JSON inválido" });
    }
  }

  try {
    if (method === "GET" && path === "/ping") return json(200, { ok: true });

    if (method === "GET" && path === "/stats") {
      const raw = Number(event.queryStringParameters?.days ?? 30);
      const days = Number.isInteger(raw) && raw >= 0 && raw <= 3650 ? raw : 30;
      return json(200, await stats(days));
    }

    if (method === "POST" && path === "/save") {
      const clean = validateData(body.data);
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET,
        Key: "data/links.json",
        Body: JSON.stringify(clean, null, 2),
        ContentType: "application/json; charset=utf-8",
        CacheControl: "public, max-age=60",
      }));
      await invalidate(["/data/links.json"]);
      let warning;
      try { await setCollector(clean.metricsEnabled); }
      catch (e) { console.error(e); warning = "Links publicados, mas não consegui ligar/desligar a Lambda de métricas. Veja os logs."; }
      return json(200, { ok: true, data: clean, warning });
    }

    if (method === "POST" && path === "/avatar") {
      if (typeof body.data !== "string") throw new ValidationError("Imagem ausente");
      const buf = Buffer.from(body.data, "base64");
      if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) throw new ValidationError("A imagem deve ter até 2 MB");
      const img = detectImage(buf);
      if (!img) throw new ValidationError("Use JPG, PNG ou WebP");
      const key = `avatars/${Date.now()}-${randomUUID().slice(0, 8)}.${img.ext}`;
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET, Key: key, Body: buf, ContentType: img.type,
        CacheControl: "public, max-age=31536000, immutable",
      }));
      return json(200, { path: key });
    }

    return json(404, { error: "Rota não encontrada" });
  } catch (e) {
    if (e instanceof ValidationError) return json(400, { error: e.message });
    console.error(e);
    return json(500, { error: "Erro interno" });
  }
};

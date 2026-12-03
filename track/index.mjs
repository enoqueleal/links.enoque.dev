// Lambda de coleta de métricas (chamada só pelo CloudFront em GET /api/e).
// Cada evento soma +1 em contadores diários no DynamoDB. Nada de evento cru, nada de IP guardado.
//   ?t=v                       visualização da página
//   ?t=c&l=<id>                clique no link/rede <id>
//   &r=<host do referrer>&us=<utm_source>   origem (opcional)
import { DynamoDBClient, UpdateItemCommand, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});
const { TABLE, BUCKET, SALT = "", TZ_NAME = "America/Sao_Paulo" } = process.env;

const NO_CONTENT = { statusCode: 204, headers: { "cache-control": "no-store" } };
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|slack|skype|headless|lighthouse|pingdom|uptime|curl|wget|python|httpclient|java\/|go-http|okhttp|axios|node-fetch/i;

// Lê data/links.json (flag + links válidos) com cache de 60 s por instância
let cfg = null, cfgAt = 0;
async function loadConfig() {
  if (cfg && Date.now() - cfgAt < 60_000) return cfg;
  const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: "data/links.json" }));
  cfg = JSON.parse(await r.Body.transformToString());
  cfgAt = Date.now();
  return cfg;
}

export const dayKey = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ_NAME, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

const header = (ev, k) => (ev.headers && ev.headers[k]) || "";
const clean = (s, max) => String(s || "").toLowerCase().slice(0, max).replace(/[^a-z0-9._-]/g, "");

export function deviceOf(ev, ua) {
  if (header(ev, "cloudfront-is-tablet-viewer") === "true") return "tablet";
  if (header(ev, "cloudfront-is-mobile-viewer") === "true") return "mobile";
  if (header(ev, "cloudfront-is-desktop-viewer") === "true") return "desktop";
  return /ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "mobile" : "desktop";
}

export function osOf(ua) {
  if (/iphone|ipad|ipod/i.test(ua)) return "iOS";
  if (/android/i.test(ua)) return "Android";
  if (/windows/i.test(ua)) return "Windows";
  if (/mac os x|macintosh/i.test(ua)) return "macOS";
  if (/cros/i.test(ua)) return "ChromeOS";
  if (/linux/i.test(ua)) return "Linux";
  return "Outro";
}

const HOST_ALIASES = { "t.co": "x.com", "twitter.com": "x.com", "lnkd.in": "linkedin.com", "youtu.be": "youtube.com" };
export function sourceOf(q) {
  const utm = clean(q.us, 40);
  if (utm) return utm;
  let host = clean(q.r, 100).replace(/^(www|m|l|lm|mobile)\./, "");
  if (!host || !host.includes(".")) return "direto";
  return HOST_ALIASES[host] || host;
}

function visitorId(ev, day) {
  const addr = header(ev, "cloudfront-viewer-address") || ev.requestContext?.http?.sourceIp || "";
  const ip = addr.includes(":") ? addr.slice(0, addr.lastIndexOf(":")) : addr; // remove a porta
  return createHash("sha256").update(`${SALT}|${day}|${ip}|${header(ev, "user-agent")}`).digest("hex").slice(0, 24);
}

// true se for a primeira vez no dia (marca expira sozinha em 3 dias via TTL)
async function firstTime(day, key) {
  try {
    await ddb.send(new PutItemCommand({
      TableName: TABLE,
      Item: { pk: { S: `u#${day}` }, sk: { S: key }, exp: { N: String(Math.floor(Date.now() / 1000) + 3 * 86400) } },
      ConditionExpression: "attribute_not_exists(pk)",
    }));
    return true;
  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") return false;
    throw e;
  }
}

// Soma contadores no item s / <dia>#<chave>
function add(day, key, counters, set = {}) {
  const names = {}, values = { ":one": { N: "1" } }, adds = [], sets = [];
  Object.entries(counters).forEach(([k, on], i) => {
    if (!on) return;
    names[`#a${i}`] = k; adds.push(`#a${i} :one`);
  });
  Object.entries(set).forEach(([k, v], i) => {
    names[`#s${i}`] = k; values[`:s${i}`] = { S: String(v) }; sets.push(`#s${i} = :s${i}`);
  });
  if (!adds.length) return Promise.resolve();
  return ddb.send(new UpdateItemCommand({
    TableName: TABLE,
    Key: { pk: { S: "s" }, sk: { S: `${day}#${key}` } },
    UpdateExpression: `ADD ${adds.join(", ")}` + (sets.length ? ` SET ${sets.join(", ")}` : ""),
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  }));
}

export const handler = async (event) => {
  try {
    if (event.requestContext?.http?.method !== "GET") return NO_CONTENT;
    const ua = header(event, "user-agent");
    if (!ua || BOT_RE.test(ua)) return NO_CONTENT;

    const conf = await loadConfig();
    if (conf.metricsEnabled !== true) return NO_CONTENT; // flag desligada: não grava nada

    const q = event.queryStringParameters || {};
    const day = dayKey();
    const vid = visitorId(event, day);
    const src = sourceOf(q);

    if (q.t === "v") {
      const isNew = await firstTime(day, `v#${vid}`);
      const country = /^[A-Z]{2}$/.test(header(event, "cloudfront-viewer-country")) ? header(event, "cloudfront-viewer-country") : "??";
      await Promise.all([
        add(day, "total", { views: true, uniqueViews: isNew }),
        add(day, `src#${src}`, { views: true }),
        add(day, `country#${country}`, { views: true }),
        add(day, `device#${deviceOf(event, ua)}`, { views: true }),
        add(day, `os#${osOf(ua)}`, { views: true }),
      ]);
    } else if (q.t === "c") {
      const id = String(q.l || "");
      const links = (conf.links || []).map((l) => ({ ...l, kind: "link" }))
        .concat((conf.socials || []).map((s) => ({ ...s, title: s.label, kind: "social" })));
      const link = links.find((l) => l.id && l.id === id);
      if (!link) return NO_CONTENT; // só conta links que existem na página
      const [newAny, newLink] = await Promise.all([firstTime(day, `c#${vid}`), firstTime(day, `c#${vid}#${id}`)]);
      await Promise.all([
        add(day, "total", { clicks: true, uniqueClicks: newAny }),
        add(day, `link#${id}`, { clicks: true, uniqueClicks: newLink }, { title: link.title, url: link.url, kind: link.kind }),
        add(day, `src#${src}`, { clicks: true }),
      ]);
    }
  } catch (e) {
    console.error(e); // métrica nunca quebra a página: sempre 204
  }
  return NO_CONTENT;
};

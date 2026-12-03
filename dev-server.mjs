// Servidor local para desenvolvimento: página + admin + métricas, sem AWS e sem dependências.
// Uso:  node dev-server.mjs            → http://localhost:3000  e  http://localhost:3000/admin/
//       PORT=8080 ADMIN_TOKEN=meu-token node dev-server.mjs
// Simula as duas Lambdas. Seus dados locais ficam em .local/ (apague a pasta para recomeçar).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateData, detectImage, ValidationError } from "./lambda/validate.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, "site");
const LOCAL = path.join(ROOT, ".local");
const PORT = Number(process.env.PORT || 3000);
const TOKEN = process.env.ADMIN_TOKEN || "dev-token-local";
const TZ = "America/Sao_Paulo";

fs.mkdirSync(path.join(LOCAL, "avatars"), { recursive: true });
const DATA_FILE = path.join(LOCAL, "links.json");
const STATS_FILE = path.join(LOCAL, "stats.json");
if (!fs.existsSync(DATA_FILE)) fs.copyFileSync(path.join(SITE, "data", "links.json"), DATA_FILE);

// ---------- "DynamoDB" local: contadores em .local/stats.json ----------
let store = { counters: {}, seen: {} };
try { store = JSON.parse(fs.readFileSync(STATS_FILE, "utf8")); } catch {}
const persist = () => fs.writeFileSync(STATS_FILE, JSON.stringify(store));
const dayKey = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const firstTime = (k) => (store.seen[k] ? false : (store.seen[k] = true));
function add(day, key, counters, set = {}) {
  const it = (store.counters[`${day}#${key}`] ||= {});
  for (const [k, on] of Object.entries(counters)) if (on) it[k] = (it[k] || 0) + 1;
  Object.assign(it, set);
}

const BOT_RE = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|discord|slack|headless|curl|wget|python/i;
const deviceOf = (ua) => (/ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "mobile" : "desktop");
const osOf = (ua) => /iphone|ipad|ipod/i.test(ua) ? "iOS" : /android/i.test(ua) ? "Android" : /windows/i.test(ua) ? "Windows"
  : /mac os x|macintosh/i.test(ua) ? "macOS" : /linux/i.test(ua) ? "Linux" : "Outro";
const clean = (s, n) => String(s || "").toLowerCase().slice(0, n).replace(/[^a-z0-9._-]/g, "");
function sourceOf(q) {
  const utm = clean(q.get("us"), 40); if (utm) return utm;
  const host = clean(q.get("r"), 100).replace(/^(www|m|l|lm|mobile)\./, "");
  return host.includes(".") ? ({ "t.co": "x.com", "lnkd.in": "linkedin.com", "youtu.be": "youtube.com" }[host] || host) : "direto";
}

function track(req, q) {
  const ua = req.headers["user-agent"] || "";
  const conf = readData();
  if (!ua || BOT_RE.test(ua) || conf.metricsEnabled !== true) return;
  const day = dayKey();
  const vid = crypto.createHash("sha256").update(`${day}|${req.socket.remoteAddress}|${ua}`).digest("hex").slice(0, 24);
  const src = sourceOf(q);
  if (q.get("t") === "v") {
    const isNew = firstTime(`${day}#v#${vid}`);
    add(day, "total", { views: true, uniqueViews: isNew });
    add(day, `src#${src}`, { views: true });
    add(day, "country#??", { views: true }); // localmente não há país (no CloudFront vem pelo header)
    add(day, `device#${deviceOf(ua)}`, { views: true });
    add(day, `os#${osOf(ua)}`, { views: true });
  } else if (q.get("t") === "c") {
    const id = q.get("l");
    const all = (conf.links || []).map((l) => ({ ...l, kind: "link" })).concat((conf.socials || []).map((s) => ({ ...s, title: s.label, kind: "social" })));
    const link = all.find((l) => l.id && l.id === id);
    if (!link) return;
    add(day, "total", { clicks: true, uniqueClicks: firstTime(`${day}#c#${vid}`) });
    add(day, `link#${id}`, { clicks: true, uniqueClicks: firstTime(`${day}#c#${vid}#${id}`) }, { title: link.title, url: link.url, kind: link.kind });
    add(day, `src#${src}`, { clicks: true });
  }
  persist();
}

function stats(days) {
  const today = dayKey();
  const from = days > 0 ? dayKey(new Date(Date.now() - (days - 1) * 86400000)) : "0000-00-00";
  const daily = {}, links = {}, dims = { src: {}, country: {}, device: {}, os: {} };
  const totals = { views: 0, uniqueViews: 0, clicks: 0, uniqueClicks: 0 };
  for (const sk of Object.keys(store.counters).sort()) {
    const [day, kind, ...rest] = sk.split("#"); const key = rest.join("#"); const it = store.counters[sk];
    if (day < from || day > today) continue;
    if (kind === "total") {
      const d = (daily[day] = { views: it.views || 0, uniqueViews: it.uniqueViews || 0, clicks: it.clicks || 0, uniqueClicks: it.uniqueClicks || 0 });
      for (const k in totals) totals[k] += d[k];
    } else if (kind === "link") {
      const l = (links[key] ||= { id: key, clicks: 0, uniqueClicks: 0 });
      l.clicks += it.clicks || 0; l.uniqueClicks += it.uniqueClicks || 0; Object.assign(l, { title: it.title, url: it.url, kind: it.kind });
    } else if (dims[kind]) {
      const d = (dims[kind][key] ||= { key, views: 0, clicks: 0 });
      d.views += it.views || 0; d.clicks += it.clicks || 0;
    }
  }
  const start = days > 0 ? from : Object.keys(daily).sort()[0] || today;
  const series = [];
  for (let t = Date.parse(start + "T12:00:00Z"); ; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > today) break;
    series.push({ day: d, ...(daily[d] || { views: 0, uniqueViews: 0, clicks: 0, uniqueClicks: 0 }) });
  }
  const by = (a, k) => a.sort((x, y) => y[k] - x[k]);
  return {
    from: start, to: today, totals, daily: series, links: by(Object.values(links), "clicks"),
    sources: by(Object.values(dims.src), "views"), countries: by(Object.values(dims.country), "views"),
    devices: by(Object.values(dims.device), "views"), os: by(Object.values(dims.os), "views"),
    collectorRunning: readData().metricsEnabled === true,
  };
}

// ---------- API de admin (mesmas rotas da Lambda) ----------
const readData = () => JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
function send(res, status, body, headers = {}) {
  res.writeHead(status, { "cache-control": "no-store", ...headers });
  res.end(body);
}
const sendJson = (res, status, obj) => send(res, status, JSON.stringify(obj), { "content-type": "application/json; charset=utf-8" });

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new ValidationError("Requisição grande demais"); chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}

async function admin(req, res, route, q) {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return sendJson(res, 401, { error: "Não autorizado" });
  try {
    if (req.method === "GET" && route === "/ping") return sendJson(res, 200, { ok: true });
    if (req.method === "GET" && route === "/stats") {
      const n = Number(q.get("days") ?? 30);
      return sendJson(res, 200, stats(Number.isInteger(n) && n >= 0 ? n : 30));
    }
    const body = JSON.parse((await readBody(req)) || "{}");
    if (req.method === "POST" && route === "/save") {
      const data = validateData(body.data);
      fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
      return sendJson(res, 200, { ok: true, data });
    }
    if (req.method === "POST" && route === "/avatar") {
      const buf = Buffer.from(String(body.data || ""), "base64");
      const img = detectImage(buf);
      if (!img || buf.length > 2 * 1024 * 1024) throw new ValidationError("Use JPG, PNG ou WebP de até 2 MB");
      const key = `avatars/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${img.ext}`;
      fs.writeFileSync(path.join(LOCAL, key), buf);
      return sendJson(res, 200, { path: key });
    }
    return sendJson(res, 404, { error: "Rota não encontrada" });
  } catch (e) {
    if (e instanceof ValidationError || e instanceof SyntaxError) return sendJson(res, 400, { error: e.message });
    console.error(e); return sendJson(res, 500, { error: "Erro interno" });
  }
}

// ---------- Arquivos estáticos ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };
function serveFile(res, file) {
  fs.readFile(file, (err, buf) => err ? send(res, 404, "Não encontrado") : send(res, 200, buf, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }));
}
function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) || p === base ? p : null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  let p = decodeURIComponent(url.pathname);

  if (p.startsWith("/__admin/")) return admin(req, res, p.slice("/__admin".length), url.searchParams);
  if (p === "/api/e") { try { track(req, url.searchParams); } catch (e) { console.error(e); } return send(res, 204, ""); }
  if (p === "/admin/api-config.js") return send(res, 200, 'window.ADMIN_API_URL = "/__admin";\n', { "content-type": TYPES[".js"] });
  if (p === "/data/links.json") return serveFile(res, DATA_FILE);
  if (p.startsWith("/avatars/")) { const f = safeJoin(LOCAL, p.slice(1)); return f ? serveFile(res, f) : send(res, 403, ""); }

  if (p.endsWith("/")) p += "index.html";
  else if (!path.extname(p)) { // pasta sem barra: redireciona (igual ao CloudFront) para os caminhos relativos funcionarem
    res.writeHead(301, { location: p + "/" + url.search }); return res.end();
  }
  const f = safeJoin(SITE, p.slice(1));
  return f ? serveFile(res, f) : send(res, 403, "");
}).listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Página: http://localhost:${PORT}/`);
  console.log(`  Admin:  http://localhost:${PORT}/admin/   (token: ${TOKEN})`);
  console.log(`  Dados locais em ${path.relative(process.cwd(), LOCAL) || "."}/ — apague a pasta para recomeçar\n`);
});

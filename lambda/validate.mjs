// Validação e limpeza do JSON da página. Tudo que não está aqui é descartado.
import { randomUUID } from "node:crypto";
export class ValidationError extends Error {}

const ICON_RE = /^[\p{L}\p{N}\p{Extended_Pictographic}\p{M}‍️_-]{0,20}$/u;

function str(v, field, { max, min = 0 } = {}) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw new ValidationError(`${field}: precisa ser texto`);
  v = v.trim();
  if (v.length < min) throw new ValidationError(`${field}: obrigatório`);
  if (v.length > max) throw new ValidationError(`${field}: máximo de ${max} caracteres`);
  return v;
}

function url(v, field) {
  v = str(v, field, { max: 2000, min: 1 });
  let u;
  try { u = new URL(v); } catch { throw new ValidationError(`${field}: URL inválida`); }
  if (!["https:", "http:", "mailto:", "tel:"].includes(u.protocol))
    throw new ValidationError(`${field}: use https://, http://, mailto: ou tel:`);
  return v;
}

function icon(v, field) {
  v = str(v, field, { max: 20 });
  if (!ICON_RE.test(v)) throw new ValidationError(`${field}: ícone inválido`);
  return v;
}

// ID estável de cada link (as métricas por link usam esse ID, não o título)
const newId = () => randomUUID().replace(/-/g, "").slice(0, 8);
function id(v, seen) {
  let out = typeof v === "string" && /^[a-z0-9]{6,12}$/.test(v) && !seen.has(v) ? v : newId();
  while (seen.has(out)) out = newId();
  seen.add(out);
  return out;
}

function avatar(v) {
  v = str(v, "Foto", { max: 500 });
  if (v === "") return v;
  if (/^avatars\/[\w.-]+$/.test(v)) return v;          // enviada pelo admin
  if (/^assets\/[\w-]+\.(jpg|png|webp)$/.test(v)) return v; // foto inicial publicada junto com o site
  if (/^https:\/\//.test(v)) return url(v, "Foto");   // URL externa
  throw new ValidationError("Foto: use uma URL https:// ou envie uma imagem");
}

export function validateData(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new ValidationError("Dados ausentes");

  const theme = d.theme === "light" ? "light" : "dark";
  const accent = str(d.accent || "#ff9900", "Cor", { max: 7 });
  if (!/^#[0-9a-fA-F]{6}$/.test(accent)) throw new ValidationError("Cor: use o formato #RRGGBB");
  const ga = str(d.gaMeasurementId, "Google Analytics", { max: 20 });
  if (ga && !/^G-[A-Z0-9]{4,16}$/.test(ga)) throw new ValidationError("Google Analytics: use o formato G-XXXXXXX");

  if (!Array.isArray(d.links || [])) throw new ValidationError("Links: lista inválida");
  if (!Array.isArray(d.socials || [])) throw new ValidationError("Redes: lista inválida");
  if ((d.links || []).length > 50) throw new ValidationError("Máximo de 50 links");
  if ((d.socials || []).length > 12) throw new ValidationError("Máximo de 12 ícones de redes");

  const seen = new Set();
  return {
    name: str(d.name, "Nome", { max: 80, min: 1 }),
    bio: str(d.bio, "Bio", { max: 300 }),
    avatar: avatar(d.avatar),
    theme,
    accent,
    gaMeasurementId: ga,
    metricsEnabled: d.metricsEnabled === true,
    links: (d.links || []).map((l, i) => ({
      id: id(l?.id, seen),
      title: str(l?.title, `Link ${i + 1} (título)`, { max: 100, min: 1 }),
      url: url(l?.url, `Link ${i + 1} (URL)`),
      icon: icon(l?.icon, `Link ${i + 1} (ícone)`),
      featured: l?.featured === true,
    })),
    socials: (d.socials || []).map((s, i) => ({
      id: id(s?.id, seen),
      label: str(s?.label, `Rede ${i + 1} (nome)`, { max: 40, min: 1 }),
      url: url(s?.url, `Rede ${i + 1} (URL)`),
      icon: icon(s?.icon, `Rede ${i + 1} (ícone)`),
    })),
  };
}

// Confere a "assinatura" do arquivo para garantir que é mesmo uma imagem
export function detectImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", type: "image/png" };
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

// cards.json だけから作品を読み、旧形式を正規化して安全な画像URLを作ります。変更は全カードの内容に影響します。
import { CONFIG } from "./config.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE_PATTERN = /\.(png|jpe?g|svg)$/i;
const HOSTS = {
  youtube: new Set(["www.youtube.com", "youtu.be"]),
  x: new Set(["x.com", "twitter.com"])
};

export function encodePath(path) {
  return path.normalize("NFC").split("/").map(part => encodeURIComponent(part)).join("/");
}

export function imageUrl(record) {
  return new URL(CONFIG.images.base + encodePath(record.file), document.baseURI).href;
}

export function validLink(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!["youtube", "x", "other"].includes(raw.kind)) {
    console.warn("[cards] 種別が不明なリンクを表示しません:", raw.kind);
    return null;
  }
  const kind = raw.kind;
  try {
    const url = new URL(String(raw.url || ""));
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("https only");
    if (kind !== "other" && !HOSTS[kind].has(url.hostname)) throw new Error("host mismatch");
    return {
      label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : "リンク",
      kind, url: url.href
    };
  } catch {
    console.warn("[cards] 無効な URL を表示しません:", raw.url);
    return null;
  }
}

function slugify(value) {
  return String(value).normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-");
}

function normalizeRecord(raw, index, used) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    console.warn(`[cards] ${index + 1}件目はレコードではありません。`);
    return null;
  }
  const rawFile = typeof raw.file === "string" ? raw.file : "";
  const initialFile = rawFile.normalize("NFC");
  if (rawFile !== initialFile) console.warn(`[cards] ファイル名を NFC 化しました。実ファイル名も確認してください: ${rawFile}`);
  const file = initialFile.replace(/^images\//, "");
  if (file !== initialFile) console.warn(`[cards] images/ 接頭辞を除去しました: ${initialFile}`);
  if (!file || !FILE_PATTERN.test(file) || file.startsWith("/") || file.split("/").some(part => part === ".." || part === ".")) {
    console.warn(`[cards] ファイル名が不正です: ${initialFile}`);
    return null;
  }
  if (!Number.isInteger(raw.width) || raw.width < 1 || !Number.isInteger(raw.height) || raw.height < 1) {
    console.warn(`[cards] 画像の寸法がありません: ${file}`);
    return null;
  }
  const hasAlt = typeof raw.alt === "string" && Boolean(raw.alt.trim());
  if (!hasAlt) console.warn(`[cards] alt 未設定・要確認: ${file}`);
  const alt = hasAlt ? raw.alt.trim() : `画像の説明は未設定です（ファイル名: ${file}）。`;
  const initialId = String(raw.id || "").normalize("NFC");
  const legacyId = ID_PATTERN.test(initialId) ? "" : initialId;
  let id = legacyId ? slugify(initialId) : initialId;
  if (!id) id = `img-${String(index + 1).padStart(4, "0")}`;
  if (!ID_PATTERN.test(id)) id = id.slice(0, 64).replace(/-+$/, "");
  if (legacyId) console.warn(`[cards] 旧 ID を変換しました: ${initialId} → ${id}`);
  const base = id;
  let suffix = 2;
  while (used.has(id)) {
    const tail = `-${suffix++}`;
    id = `${base.slice(0, 64 - tail.length).replace(/-+$/, "")}${tail}`;
  }
  if (id !== base) console.warn(`[cards] 重複 ID を回避しました: ${base} → ${id}`);
  used.add(id);
  const rawLinks = Array.isArray(raw.links)
    ? raw.links
    : typeof raw.url === "string" && raw.url ? [{ label: "リンク", kind: "other", url: raw.url }] : [];
  const links = rawLinks.map(validLink).filter(Boolean);
  const hasTitle = typeof raw.title === "string" && Boolean(raw.title.trim());
  const hasType = typeof raw.type === "string" && Boolean(raw.type.trim());
  if (!hasTitle) console.warn(`[cards] title 未設定・要確認: ${file}`);
  if (!hasType) console.warn(`[cards] type 未設定・要確認: ${file}`);
  const title = hasTitle ? raw.title.trim() : file;
  const type = hasType ? raw.type.trim() : "その他";
  return {
    id, legacyId,
    file,
    title, summary: typeof raw.summary === "string" ? raw.summary : "",
    description: typeof raw.description === "string" ? raw.description : "",
    type, links,
    tags: Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === "string") : [],
    alt, date: typeof raw.date === "string" ? raw.date : "",
    width: raw.width, height: raw.height,
    credit: typeof raw.credit === "string" ? raw.credit : "",
    draft: raw.draft !== false || !hasAlt || !hasTitle || !hasType,
    render: raw.render === "3d" ? "3d" : raw.render === "css" ? "css" : CONFIG.effects.stageForSvg
  };
}

export async function loadCards() {
  const url = new URL(CONFIG.data.path, document.baseURI);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cards.json: HTTP ${response.status}`);
  const data = await response.json();
  const originals = Array.isArray(data) ? data : data?.cards;
  if (!Array.isArray(originals)) throw new Error("cards.json に cards 配列がありません");
  if (!Array.isArray(data) && data.version !== 2) console.warn(`[cards] version ${data.version} を読み取り、v2 形式に正規化します。`);
  const used = new Set();
  const cards = originals.map((record, index) => normalizeRecord(record, index, used)).filter(Boolean);
  const byId = new Map(cards.map(record => [record.id, record]));
  for (const record of cards) if (record.legacyId && !byId.has(record.legacyId)) byId.set(record.legacyId, record);
  return { cards, byId };
}

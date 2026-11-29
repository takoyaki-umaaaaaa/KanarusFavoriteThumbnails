// 配信する自作コード・JSON・実ファイルの禁則と必須条件を検査します。変更は公開前の PASS/FAIL 判定に影響します。
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ID_PATTERN, IMAGE_EXTENSION, UNSAFE_FILENAME, imageSize, walkImages } from "./image-meta.mjs";
import { auditSvg } from "./svg-audit.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const passes = [];
const warnings = [];
const failures = [];
const pass = message => passes.push(message);
const warn = message => warnings.push(message);
const fail = message => failures.push(message);

async function exists(file) {
  try { await stat(file); return true; }
  catch { return false; }
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n]*/gm, "$1");
}

async function siteSources() {
  const files = [];
  async function visit(folder, relative) {
    const absoluteFolder = path.join(root, folder, relative);
    for (const entry of await readdir(absoluteFolder, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const name = `${relative}${entry.name}`;
      if (entry.isDirectory()) {
        if (folder === "js" && entry.name === "vendor") continue;
        await visit(folder, `${name}/`);
      } else if (entry.isFile() && /\.(js|mjs|css)$/i.test(entry.name)) {
        files.push({ label: `${folder}/${name}`, absolute: path.join(absoluteFolder, entry.name) });
      }
    }
  }
  await visit("js", "");
  await visit("css", "");
  await visit("dev", "");
  await visit("tools", "");
  return files;
}

async function checkSource() {
  const patterns = [
    ["DOM の HTML 代入", new RegExp(["inner", "HTML"].join(""), "i")],
    ["DOM の挿入API", new RegExp(["insertAdjacent", "HTML"].join(""), "i")],
    ["DOM の write", new RegExp(["document", "\\s*\\.\\s*", "write"].join(""), "i")],
    ["放射 Canvas グラデーション", new RegExp(["create", "Radial", "Gradient"].join(""), "i")],
    ["ブルーム処理", new RegExp(["Unreal", "BloomPass"].join(""), "i")],
    ["ブルーム一般", new RegExp(`\\b${["blo", "om"].join("")}\\b`, "i")],
    ["合成パス", new RegExp(["Effect", "Composer"].join(""), "i")],
    ["add-ons 読み込み", new RegExp(["three", "\\/", "addons"].join(""), "i")],
    ["examples モジュール", new RegExp(["examples", "\\/", "jsm"].join(""), "i")],
    ["反射のUV移動", /\bmap\s*\.\s*offset\b/i],
    ["画像の輝度フィルタ", /\bfilter\s*:\s*(?:brightness|contrast|saturate|hue-rotate|sepia|grayscale)\s*\(/i],
    ["画像へのscreen合成", /mix-blend-mode\s*:\s*screen\b/i],
    ["フィルム調トーンマッピング", new RegExp(["ACES", "Filmic", "ToneMapping"].join(""), "i")],
    ["中央の点光源", new RegExp(["Point", "Light"].join(""), "i")]
  ];
  const sources = await siteSources();
  for (const file of sources) {
    const clean = stripComments(await readFile(file.absolute, "utf8"));
    for (const [label, expression] of patterns) if (expression.test(clean)) fail(`${file.label}: 禁止 ${label}`);
  }
  if (!failures.length) pass(`自作 JS/CSS ${sources.length} ファイルに禁則なし（公式 js/vendor/ は除外）`);
  const required = [
    ["js/three/detail.js", [/MeshPhysicalMaterial/, /clearcoat/, /PMREMGenerator/, /\.texture\b/, /envMap/, /NoToneMapping/, /\bPoints\b/]],
    ["js/three/transition.js", [/rotation\.y/, /Math\.PI\s*\*\s*2/, /\bPoints\b/]],
    ["js/three/texture.js", [/SRGBColorSpace/, /2048/, /DataTexture/]],
    ["js/fx-fallback.js", [/rotateY/]],
    ["js/stage.js", [/stageBox/, /artRect/, /stageRect/]],
    ["js/three/env.js", [/paintWindow\(ctx, \.50/, /paintWindow\(ctx, \.38/, /paintWindow\(ctx, \.60/]]
  ];
  for (const [name, checks] of required) {
    const file = path.join(root, name);
    if (!await exists(file)) { fail(`${name} がありません`); continue; }
    const source = await readFile(file, "utf8");
    for (const check of checks) if (!check.test(source)) fail(`${name}: 必須の ${check} がありません`);
  }
  const vendor = path.join(root, "js", "vendor", "three.module.js");
  if (!await exists(vendor)) fail("Three.js 0.160.0 の同梱ファイルがありません");
  else if (!/REVISION\s*=\s*['"]160['"]/.test(await readFile(vendor, "utf8"))) fail("Three.js の同梱版が r160 ではありません");
  else pass("同梱 Three.js r160 / 物理反射・前後板・粒子の必須コードを確認");
}

async function checkHtmlAndDocs() {
  for (const name of ["index.html", "404.html", ".nojekyll", "data/cards.schema.json", "tools/cards-editor.html", "README.md", "CREDITS.md", "LICENSE"]) {
    if (!await exists(path.join(root, name))) fail(`${name} がありません`);
  }
  for (const name of ["index.html", "404.html"]) {
    if (!await exists(path.join(root, name))) continue;
    const html = await readFile(path.join(root, name), "utf8");
    if (!/<html\s+lang=["']ja["']/i.test(html)) fail(`${name}: lang=ja がありません`);
    if (/<style\b/i.test(html) || /<script\b(?![^>]*\bsrc\s*=)/i.test(html)) fail(`${name}: インライン style/script を含みます`);
    if (!html.includes("Content-Security-Policy")) fail(`${name}: CSP がありません`);
    if (name === "index.html") {
      if (html.indexOf("Content-Security-Policy") > html.indexOf("<script")) fail("index.html: CSP は script より前に置いてください");
      if ((html.match(/<h1\b/g) || []).length !== 1) fail("index.html: h1 は一つにしてください");
    }
  }
  if (await exists(path.join(root, "tools", "cards-editor.html"))) {
    const editor = await readFile(path.join(root, "tools", "cards-editor.html"), "utf8");
    if (!/webkitdirectory/.test(editor) || !/cards-editor\.js/.test(editor)) fail("cards-editor.html: フォルダ投入または外部JSがありません");
  }
  if (!failures.length) pass("GitHub Pages・CSP・編集画面・文書の必須ファイルを確認");
}

function distance(a, b) {
  const left = [...a];
  const right = [...b];
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[right.length];
}

function linkValid(link) {
  if (!link || typeof link.label !== "string" || !link.label.trim() || !["youtube", "x", "other"].includes(link.kind)) return false;
  try {
    const url = new URL(link.url);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (link.kind === "youtube") return ["www.youtube.com", "youtu.be"].includes(url.hostname);
    if (link.kind === "x") return ["x.com", "twitter.com"].includes(url.hostname);
    return true;
  } catch { return false; }
}

async function checkCardsAndImages() {
  const file = path.join(root, "data", "cards.json");
  if (!await exists(file)) { fail("data/cards.json がありません"); return; }
  let parsed;
  try { parsed = JSON.parse(await readFile(file, "utf8")); }
  catch (error) { fail(`cards.json が JSON として読めません: ${error.message}`); return; }
  if (parsed.version !== 2 || !Array.isArray(parsed.cards)) { fail("cards.json は version:2 / cards 配列が必要です"); return; }
  const images = await walkImages(path.join(root, "images"), { includeSample: true });
  const actual = new Map(images.map(entry => [entry.file, entry]));
  const seenIds = new Set();
  const seenFiles = new Set();
  const types = new Set();
  for (const [index, card] of parsed.cards.entries()) {
    const label = `cards[${index}]`;
    if (!card || typeof card !== "object") { fail(`${label} がレコードではありません`); continue; }
    if (typeof card.id !== "string" || !ID_PATTERN.test(card.id)) fail(`${label}: ID は小文字ASCIIのslugにしてください`);
    if (seenIds.has(card.id)) fail(`${label}: ID 重複 ${card.id}`);
    seenIds.add(card.id);
    if (typeof card.file !== "string" || !card.file || !IMAGE_EXTENSION.test(card.file)
      || card.file.startsWith("/") || card.file.startsWith("images/")
      || card.file.split("/").some(part => part === "." || part === "..")) {
      fail(`${label}: file が images/ 相対の PNG/JPG/JPEG/SVG ではありません`);
      continue;
    }
    if (card.file !== card.file.normalize("NFC")) fail(`${label}: file が NFD です: ${card.file}`);
    if (seenFiles.has(card.file)) fail(`${label}: file 重複 ${card.file}`);
    seenFiles.add(card.file);
    if (typeof card.alt !== "string" || !card.alt.trim()) fail(`${label}: alt が空です（画像を見て客観的に入力）`);
    if (typeof card.title !== "string" || !card.title.trim()) fail(`${label}: title が空です`);
    if (typeof card.summary !== "string" || !card.summary.trim()) fail(`${label}: summary が空です`);
    if (typeof card.description !== "string" || !card.description.trim()) fail(`${label}: description が空です`);
    if (!Array.isArray(card.tags) || !card.tags.every(tag => typeof tag === "string")) fail(`${label}: tags は文字列の配列です`);
    if (typeof card.type !== "string" || !card.type.trim()) fail(`${label}: type が空です`);
    else types.add(card.type);
    if (!Number.isInteger(card.width) || card.width < 1 || !Number.isInteger(card.height) || card.height < 1) fail(`${label}: width/height は正の整数です`);
    if (typeof card.draft !== "boolean") fail(`${label}: draft を true/false で指定してください`);
    if (!Array.isArray(card.links)) fail(`${label}: links は配列です`);
    else for (const link of card.links) if (!linkValid(link)) fail(`${label}: 無効な https リンク ${link?.url || "（空）"}`);
    if (card.render && !["css", "3d"].includes(card.render)) fail(`${label}: render は css / 3d だけです`);
    const match = actual.get(card.file);
    if (!match) {
      const similar = images.find(entry => entry.file.toLowerCase() === card.file.toLowerCase());
      fail(`${label}: 実ファイルがありません: ${card.file}${similar ? `（大文字小文字: ${similar.file}）` : ""}`);
      continue;
    }
    try {
      const size = await imageSize(match.absolute);
      if (Math.abs(size.width - card.width) > .5 || Math.abs(size.height - card.height) > .5) {
        fail(`${label}: JSON ${card.width}×${card.height} と実画像 ${size.width}×${size.height} の寸法が違います`);
      }
    } catch (error) { fail(`${label}: 寸法を取得できません: ${error.message}`); }
  }
  for (const entry of images) {
    if (entry.file !== entry.file.normalize("NFC")) fail(`実ファイル名が NFD: ${entry.file}`);
    if (UNSAFE_FILENAME.test(path.posix.basename(entry.file))) warn(`予約文字 #?%&+ を含む画像: ${entry.file}（make-cards --rename）`);
    if (/\.svg$/i.test(entry.file)) {
      const scan = auditSvg(await readFile(entry.absolute, "utf8"));
      if (scan.script || scan.handlers || scan.externalRefs.length || scan.importCss || scan.externalFonts) {
        warn(`SVG に script/外部参照: ${entry.file}（svg-audit で詳細確認）`);
      }
    }
  }
  const values = [...types];
  for (let a = 0; a < values.length; a++) {
    for (let b = a + 1; b < values.length; b++) {
      const edits = distance(values[a], values[b]);
      if (edits > 0 && edits <= 2) warn(`類似 type（編集距離 ${edits}）: 「${values[a]}」 / 「${values[b]}」`);
    }
  }
  let bytes = 0;
  for (const entry of images) bytes += (await stat(entry.absolute)).size;
  const mib = bytes / 1024 / 1024;
  console.log(`画像 ${images.length} ファイル / 合計 ${mib.toFixed(2)} MiB（_sample/ を含む）`);
  if (mib > 150) warn("画像が150MiBを超えました。原寸運用では pageSize を8にするなど転送量を確認してください");
  if (!failures.length) pass(`cards.json ${parsed.cards.length} 件のID・alt・リンク・寸法・実ファイルが一致`);
}

export async function checkStatic() {
  await checkSource();
  await checkHtmlAndDocs();
  await checkCardsAndImages();
  for (const message of passes) console.log(`PASS: ${message}`);
  for (const message of warnings) console.warn(`WARN: ${message}`);
  for (const message of failures) console.error(`FAIL: ${message}`);
  console.log(`検査結果: PASS ${passes.length} / WARN ${warnings.length} / FAIL ${failures.length}`);
  if (failures.length) process.exitCode = 1;
  return { passes, warnings, failures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkStatic().catch(error => { console.error(`check-static: ${error.message}`); process.exitCode = 1; });
}

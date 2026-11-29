// images/ の安全な走査・画像寸法・ASCII ID の共通規則。変更は make-cards と静的検査の解釈に影響します。
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export const IMAGE_EXTENSION = /\.(png|jpe?g|svg)$/i;
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const UNSAFE_FILENAME = /[#?%&+]/;

export async function walkImages(directory, { includeSample = false } = {}) {
  const files = [];
  async function visit(folder, relative = "") {
    const entries = (await readdir(folder, { withFileTypes: true }))
      .sort((a, b) => a.name.localeCompare(b.name, "ja"));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!includeSample && entry.name === "_sample") continue;
        await visit(path.join(folder, entry.name), next);
      } else if (entry.isFile() && IMAGE_EXTENSION.test(entry.name)) {
        files.push({ file: next, absolute: path.join(folder, entry.name) });
      }
    }
  }
  await visit(directory);
  return files;
}

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    || buffer.toString("ascii", 12, 16) !== "IHDR") throw new Error("PNG IHDR がありません");
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height) throw new Error("PNG 寸法が0です");
  return { width, height };
}

function jpegSize(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error("JPEG SOI がありません");
  const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    while (buffer[offset] === 0xff) offset++;
    if (offset >= buffer.length) break;
    const marker = buffer[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) break;
    if (sof.has(marker) && length >= 7) {
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      if (!width || !height) throw new Error("JPEG SOF 寸法が0です");
      return { width, height };
    }
    offset += length;
  }
  throw new Error("JPEG SOF が見つかりません");
}

export function svgSize(source) {
  const root = String(source).match(/<svg\b[^>]*>/i)?.[0];
  if (!root) return null;
  const attribute = key => root.match(new RegExp(`(?:^|\\s)${key}\\s*=\\s*(['"])(.*?)\\1`, "i"))?.[2];
  const values = attribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (values?.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) {
    return { width: values[2], height: values[3] };
  }
  const length = value => {
    const found = value?.trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
    return found ? Number(found[1]) : 0;
  };
  const width = length(attribute("width"));
  const height = length(attribute("height"));
  return width > 0 && height > 0 ? { width, height } : null;
}

export async function imageSize(absolute) {
  const extension = path.extname(absolute).toLowerCase();
  const buffer = await readFile(absolute);
  if (extension === ".png") return pngSize(buffer);
  if (extension === ".jpg" || extension === ".jpeg") return jpegSize(buffer);
  if (extension === ".svg") {
    const size = svgSize(buffer.toString("utf8"));
    if (!size) throw new Error("SVG に viewBox も width/height もありません");
    return size;
  }
  throw new Error(`未対応の画像形式: ${extension}`);
}

export function slugFromFilename(file) {
  const name = path.basename(file, path.extname(file));
  const slug = name.normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-")
    .slice(0, 64).replace(/-+$/, "");
  return /[^\x00-\x7f]/.test(name) && !/[a-z]/.test(slug) ? "" : slug;
}

export function nextImageId(used) {
  let maximum = 0;
  for (const id of used) {
    const match = /^img-(\d+)$/.exec(id);
    if (match) maximum = Math.max(maximum, Number(match[1]));
  }
  let candidate;
  do { maximum++; candidate = `img-${String(maximum).padStart(4, "0")}`; }
  while (used.has(candidate));
  return candidate;
}

export function uniqueId(base, used) {
  let id = base.slice(0, 64).replace(/-+$/, "");
  if (!id) id = nextImageId(used);
  let suffix = 2;
  while (used.has(id)) {
    const tail = `-${suffix++}`;
    id = `${base.slice(0, 64 - tail.length).replace(/-+$/, "")}${tail}`;
  }
  used.add(id);
  return id;
}

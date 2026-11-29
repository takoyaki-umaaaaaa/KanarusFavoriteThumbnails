// images/ の新規原寸ファイルだけを cards.json に追記します。変更はデータの下書きと、--rename 時だけ実ファイル名に影響します。
import { access, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ID_PATTERN, UNSAFE_FILENAME, imageSize, nextImageId, slugFromFilename, uniqueId, walkImages } from "./image-meta.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function optionsFrom(args) {
  const options = { root: projectRoot, includeSample: false, rename: false, dryRun: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--root") {
      if (!args[index + 1]) throw new Error("--root の後にフォルダを指定してください");
      options.root = path.resolve(args[++index]);
    } else if (arg === "--include-sample") options.includeSample = true;
    else if (arg === "--rename") options.rename = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`不明なオプション: ${arg}`);
  }
  return options;
}

function textSlug(value) {
  return String(value).normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-+/g, "-")
    .slice(0, 64).replace(/-+$/, "");
}

async function exists(file) {
  try { await access(file); return true; }
  catch { return false; }
}

async function readData(file) {
  if (!await exists(file)) return { version: 2, updatedAt: "", cards: [] };
  const parsed = JSON.parse(await readFile(file, "utf8"));
  if (Array.isArray(parsed)) return { version: 1, updatedAt: "", cards: parsed };
  if (!parsed || !Array.isArray(parsed.cards)) throw new Error("cards.json の cards 配列がありません");
  return parsed;
}

function normalizeExisting(originals, warnings) {
  const validIds = originals.map(card => card?.id).filter(id => ID_PATTERN.test(id));
  const used = new Set();
  for (const id of validIds) {
    if (used.has(id)) warnings.push(`cards.json の ID が重複: ${id}`);
    used.add(id);
  }
  const changed = new Set();
  const cards = originals.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      warnings.push(`${index + 1}件目がレコードではありません。編集前に修正してください`);
      return raw;
    }
    const card = { ...raw };
    const originalFile = typeof card.file === "string" ? card.file : "";
    if (originalFile !== originalFile.normalize("NFC")) warnings.push(`JSON に NFD のファイル名: ${originalFile}（実ファイルも確認）`);
    const normalizedFile = originalFile.replace(/^images\//, "").normalize("NFC");
    if (normalizedFile !== originalFile) { card.file = normalizedFile; changed.add(index); }
    if (!Array.isArray(card.links)) {
      card.links = typeof card.url === "string" && card.url.trim()
        ? [{ label: "リンク", kind: "other", url: card.url.trim() }] : [];
      changed.add(index);
    }
    if (Object.hasOwn(card, "url")) { delete card.url; changed.add(index); }
    if (!ID_PATTERN.test(card.id)) {
      const old = String(card.id || "");
      card.id = uniqueId(textSlug(old) || slugFromFilename(normalizedFile) || nextImageId(used), used);
      if (old) card.legacyId = old;
      changed.add(index);
      warnings.push(`旧 ID を変換: ${old || "（空）"} → ${card.id}`);
    }
    if (typeof card.draft !== "boolean") { card.draft = true; changed.add(index); }
    return card;
  });
  return { cards, used, changed };
}

function newCard(file, dimensions, used, originalFile) {
  const id = uniqueId(slugFromFilename(file) || nextImageId(used), used);
  const stem = path.basename(file, path.extname(file));
  const card = {
    id, file,
    title: `（仮）${stem}`,
    summary: "用途を確認するための下書きです。（仮）",
    description: "",
    type: "その他",
    links: [], tags: [], alt: "", date: "",
    width: dimensions.width, height: dimensions.height,
    credit: "", draft: true
  };
  if (/\.svg$/i.test(file)) card.render = "css";
  if (originalFile) card.originalFile = originalFile;
  return card;
}

async function targetName(entry, usedPaths, usedIds, root) {
  const dir = path.posix.dirname(entry.file);
  const folder = dir === "." ? "" : `${dir}/`;
  const extension = path.extname(entry.file).toLowerCase();
  const slug = slugFromFilename(entry.file) || nextImageId(usedIds);
  let stem = slug;
  let suffix = 2;
  let candidate = `${folder}${stem}${extension}`;
  while (usedPaths.has(candidate.normalize("NFC")) || await exists(path.join(root, "images", ...candidate.split("/")))) {
    const tail = `-${suffix++}`;
    stem = `${slug.slice(0, 64 - tail.length).replace(/-+$/, "")}${tail}`;
    candidate = `${folder}${stem}${extension}`;
  }
  usedPaths.add(candidate.normalize("NFC"));
  return candidate;
}

async function saveAtomically(file, data, renames) {
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  const completed = [];
  try {
    for (const operation of renames) {
      await rename(operation.from, operation.to);
      completed.push(operation);
    }
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temporary, data, { flag: "wx" });
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    for (const operation of completed.reverse()) {
      await rename(operation.to, operation.from).catch(rollback =>
        console.error(`リネームの巻き戻しに失敗: ${operation.to}`, rollback));
    }
    throw error;
  }
}

export async function makeCards(options) {
  const warnings = [];
  const imagesDir = path.join(options.root, "images");
  const dataFile = path.join(options.root, "data", "cards.json");
  const rawData = await readData(dataFile);
  const { cards, used, changed } = normalizeExisting(rawData.cards, warnings);
  const byFile = new Map();
  for (const [index, card] of cards.entries()) {
    if (typeof card?.file !== "string") continue;
    const normalized = card.file.normalize("NFC");
    if (byFile.has(normalized)) warnings.push(`cards.json で同じ file が重複: ${normalized}`);
    else byFile.set(normalized, index);
  }
  const entries = await walkImages(imagesDir, { includeSample: options.includeSample });
  const occupied = new Set([...entries.map(item => item.file.normalize("NFC")), ...byFile.keys()]);
  const renames = [];
  let added = 0;
  let skipped = 0;
  for (const entry of entries) {
    const oldFile = entry.file.normalize("NFC");
    const basename = path.posix.basename(entry.file);
    const directory = path.posix.dirname(entry.file);
    const unsafeDirectory = UNSAFE_FILENAME.test(directory) || directory !== directory.normalize("NFC");
    const unsafeName = UNSAFE_FILENAME.test(basename) || basename !== basename.normalize("NFC");
    if (unsafeDirectory) warnings.push(`親フォルダ名の予約文字/NFDは手動で変更してください: ${directory}`);
    if (unsafeName) warnings.push(`要注意のファイル名: ${entry.file}${unsafeDirectory ? "（親フォルダ修正後に --rename）" : options.rename ? "（ASCII名に変更）" : "（--rename で変更可）"}`);
    const existingIndex = byFile.get(oldFile);
    let dimensions;
    if (existingIndex === undefined) {
      try {
        dimensions = await imageSize(entry.absolute);
        if (!Number.isInteger(dimensions.width) || !Number.isInteger(dimensions.height)) {
          warnings.push(`SVG viewBox の小数寸法を整数pxへ丸めました: ${entry.file}`);
          dimensions = { width: Math.round(dimensions.width), height: Math.round(dimensions.height) };
        }
        if (dimensions.width < 1 || dimensions.height < 1) throw new Error("画像寸法が0です");
      } catch (error) {
        warnings.push(`寸法取得に失敗したため追記しません: ${entry.file} (${error.message})`);
        skipped++;
        continue;
      }
    }
    let finalFile = oldFile;
    if (unsafeName && options.rename && !unsafeDirectory) {
      finalFile = await targetName(entry, occupied, used, options.root);
      const target = path.join(imagesDir, ...finalFile.split("/"));
      renames.push({ from: entry.absolute, to: target, oldFile, finalFile });
      console.log(`リネーム予定: ${entry.file} → ${finalFile}`);
    }
    if (existingIndex !== undefined) {
      if (finalFile !== oldFile) {
        cards[existingIndex].file = finalFile;
        if (!cards[existingIndex].originalFile) cards[existingIndex].originalFile = entry.file;
        changed.add(existingIndex);
        byFile.delete(oldFile);
        byFile.set(finalFile, existingIndex);
      }
      continue;
    }
    const card = newCard(finalFile, dimensions, used, finalFile !== oldFile ? entry.file : "");
    cards.push(card);
    byFile.set(finalFile, cards.length - 1);
    added++;
    console.log(`追加: ${card.id} ← ${finalFile} (${card.width}×${card.height}) ※ alt は要入力`);
  }
  const migrated = changed.size;
  const changedFile = added > 0 || migrated > 0 || renames.length > 0 || rawData.version !== 2;
  const unchanged = rawData.cards.length - migrated;
  if (changedFile) {
    const updated = { ...rawData, version: 2, updatedAt: new Date().toISOString().slice(0, 10), cards };
    const content = `${JSON.stringify(updated, null, 2)}\n`;
    if (options.dryRun) console.log("--dry-run: cards.json と実ファイルは変更しません");
    else await saveAtomically(dataFile, content, renames);
  }
  for (const warning of warnings) console.warn(`警告: ${warning}`);
  console.log(`追加 ${added} 件／変更なし ${unchanged} 件／既存の形式更新 ${migrated} 件／リネーム ${renames.length} 件／寸法未取得 ${skipped} 件`);
  if (added) console.log("公開前に新規カードの alt・title・type・権利情報を確認してください。");
  return { added, unchanged, migrated, renamed: renames.length, skipped, warnings };
}

async function main() {
  const options = optionsFrom(process.argv.slice(2));
  if (options.help) {
    console.log("使い方: node tools/make-cards.mjs [--include-sample] [--rename] [--dry-run] [--root フォルダ]");
    return;
  }
  await makeCards(options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`make-cards: ${error.message}`); process.exitCode = 1; });
}

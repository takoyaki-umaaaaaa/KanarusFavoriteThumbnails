// images/ のSVGにある外部参照・script・内蔵HTML・寸法を列挙します。変更は公開前のSVG警告にだけ影響します。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { svgSize, walkImages } from "./image-meta.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function optionsFrom(args) {
  const result = { root: projectRoot, strict: false, help: false };
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--root") {
      if (!args[index + 1]) throw new Error("--root の後にフォルダを指定してください");
      result.root = path.resolve(args[++index]);
    } else if (args[index] === "--strict") result.strict = true;
    else if (args[index] === "--help" || args[index] === "-h") result.help = true;
    else throw new Error(`不明なオプション: ${args[index]}`);
  }
  return result;
}

export function auditSvg(source) {
  const clean = String(source).replace(/<!--[\s\S]*?-->/g, "");
  const opening = clean.match(/<svg\b[^>]*>/i)?.[0] || "";
  const refs = [];
  for (const match of clean.matchAll(/(?:\bhref|\bxlink:href|\bsrc)\s*=\s*(['"])(.*?)\1/gi)) {
    if (/^\s*(?:https?:)?\/\//i.test(match[2])) refs.push(match[2].trim());
  }
  for (const match of clean.matchAll(/url\(\s*['"]?((?:https?:)?\/\/[^)'"\s]+)/gi)) refs.push(match[1]);
  const importCss = /@import\b/i.test(clean);
  const externalFonts = /@font-face[\s\S]*?src\s*:[^;}]*url\(\s*['"]?(?:https?:)?\/\//i.test(clean)
    || /fonts\.(?:googleapis|gstatic)\.com/i.test(clean);
  return {
    viewBox: /\bviewBox\s*=/i.test(opening),
    dimensions: svgSize(clean),
    style: /<style\b/i.test(clean),
    foreignObject: /<foreignObject\b/i.test(clean),
    smil: /<(?:animate|animateTransform|animateMotion|set|discard)\b/i.test(clean),
    script: /<script\b/i.test(clean),
    handlers: /\bon[a-z]+\s*=/i.test(clean),
    importCss, externalFonts,
    externalRefs: [...new Set(refs)]
  };
}

export async function auditFolder(root, strict = false) {
  const entries = (await walkImages(path.join(root, "images"), { includeSample: true }))
    .filter(entry => /\.svg$/i.test(entry.file));
  let hazards = 0;
  console.log(`SVG ${entries.length} 件を監査（_sample/ を含む）`);
  for (const entry of entries) {
    const result = auditSvg(await readFile(entry.absolute, "utf8"));
    const flags = [
      result.viewBox ? "viewBoxあり" : result.dimensions ? "viewBoxなし・寸法あり" : "寸法なし",
      result.style ? "内蔵style" : "styleなし",
      result.foreignObject ? "foreignObjectあり" : "foreignObjectなし",
      result.smil ? "SMILあり" : "SMILなし"
    ];
    console.log(`${entry.file}: ${flags.join(" / ")}`);
    if (!result.viewBox) console.warn(`  注意: viewBox がありません: ${entry.file}`);
    if (result.foreignObject) console.warn(`  注意: Canvasへの静止画化ではHTML部分が欠ける場合があります: ${entry.file}`);
    if (result.script || result.handlers) {
      hazards++;
      console.warn(`  警告: script/on* が含まれます。<img> 内では script は実行されません: ${entry.file}`);
    }
    if (result.externalRefs.length || result.importCss || result.externalFonts) {
      hazards++;
      console.warn(`  警告: 外部参照あり＝その部分は <img> では表示されません: ${entry.file}`);
      for (const ref of result.externalRefs) console.warn(`    ${ref}`);
      if (result.importCss) console.warn("    @import を検出");
      if (result.externalFonts) console.warn("    外部フォントを検出");
    }
  }
  console.log(`監査結果: SVG ${entries.length} 件 / 外部参照または script の警告 ${hazards} 件`);
  if (strict && hazards) process.exitCode = 1;
  return { count: entries.length, hazards };
}

async function main() {
  const options = optionsFrom(process.argv.slice(2));
  if (options.help) {
    console.log("使い方: node tools/svg-audit.mjs [--strict] [--root フォルダ]");
    return;
  }
  await auditFolder(options.root, options.strict);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`svg-audit: ${error.message}`); process.exitCode = 1; });
}

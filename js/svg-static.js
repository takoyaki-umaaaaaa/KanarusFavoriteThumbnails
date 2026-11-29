// モーション低減時だけSVGのSMIL/CSS動きを除いたローカルBlobを作ります。変更はSVGの静止表示にだけ影響します。
import { imageUrl } from "./data.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const animatedElements = new Set(["animate", "animatetransform", "animatemotion", "set", "discard"]);
const cached = new Map();

export function isSvg(record) {
  return /\.svg$/i.test(record.file);
}

export function stripSvgMotion(source) {
  if (/<!DOCTYPE|<!ENTITY/i.test(String(source))) throw new Error("SVG_STATIC_PARSE_FAILED");
  const documentSvg = new DOMParser().parseFromString(String(source), "image/svg+xml");
  const root = documentSvg.documentElement;
  if (root.localName !== "svg" || documentSvg.querySelector("parsererror")) {
    throw new Error("SVG_STATIC_PARSE_FAILED");
  }
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (animatedElements.has(element.localName.toLowerCase()) || element.localName.toLowerCase() === "script") {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
    }
    if (element.style?.setProperty) {
      element.style.setProperty("animation", "none", "important");
      element.style.setProperty("transition", "none", "important");
    }
  }
  const stopPseudo = documentSvg.createElementNS(SVG_NS, "style");
  stopPseudo.textContent = "*::before,*::after{animation:none!important;transition:none!important}";
  root.append(stopPseudo);
  return new XMLSerializer().serializeToString(documentSvg);
}

async function staticSvgUrl(record) {
  const original = imageUrl(record);
  if (cached.has(original)) return cached.get(original);
  const pending = (async () => {
    const response = await fetch(original);
    if (!response.ok) throw new Error(`SVG_STATIC_FETCH_FAILED: HTTP ${response.status}`);
    const staticSource = stripSvgMotion(await response.text());
    return URL.createObjectURL(new Blob([staticSource], { type: "image/svg+xml" }));
  })();
  cached.set(original, pending);
  pending.catch(() => { if (cached.get(original) === pending) cached.delete(original); });
  return pending;
}

export function displayImageUrl(record, reduced = matchMedia("(prefers-reduced-motion: reduce)").matches) {
  return isSvg(record) && reduced ? staticSvgUrl(record) : Promise.resolve(imageUrl(record));
}

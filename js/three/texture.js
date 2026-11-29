// PNG/JPG/JPEG/SVG を長辺2048以内にしてGPUへ渡し、粒子用DataTextureを作ります。変更は画質・SVG劣化経路・GPUメモリに影響します。
import * as THREE from "../vendor/three.module.js";
import { imageUrl } from "../data.js";

const SVG_FILE = /\.svg$/i;

function imageError(code, record, cause) {
  const error = new Error(`${code}: ${record.file}`);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

async function decodedImage(record, existing) {
  const svg = SVG_FILE.test(record.file);
  if (!svg && existing instanceof HTMLImageElement && existing.naturalWidth > 0) return existing;
  const image = new Image();
  image.decoding = "async";
  image.src = imageUrl(record);
  try {
    if (typeof image.decode === "function") await image.decode();
    else await new Promise((resolve, reject) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", reject, { once: true });
    });
  } catch (cause) {
    throw imageError(svg ? "SVG_DECODE_FAILED" : "IMAGE_LOAD_FAILED", record, cause);
  }
  return image;
}

export function parseSvgSize(source) {
  const opening = String(source).match(/<svg\b[^>]*>/i)?.[0];
  if (!opening) return null;
  const attribute = name => opening.match(new RegExp(`\\b${name}\\s*=\\s*(['"])(.*?)\\1`, "i"))?.[2];
  const viewBox = attribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: viewBox[2], height: viewBox[3] };
  }
  const length = value => {
    const match = value?.trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
    return match ? Number(match[1]) : 0;
  };
  const width = length(attribute("width"));
  const height = length(attribute("height"));
  return width > 0 && height > 0 ? { width, height } : null;
}

async function imageSize(record, image) {
  if (!SVG_FILE.test(record.file)) return { width: image.naturalWidth || record.width, height: image.naturalHeight || record.height };
  try {
    const response = await fetch(imageUrl(record));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const dimensions = parseSvgSize(await response.text());
    if (dimensions) return dimensions;
  } catch (error) {
    console.warn(`[svg] 寸法を読み取れませんでした: ${record.file}`, error);
  }
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    return { width: image.naturalWidth, height: image.naturalHeight };
  }
  console.warn(`[svg] viewBox と自然寸法がないため 1024×1024 と仮定します: ${record.file}`);
  return { width: 1024, height: 1024 };
}

function hasVisiblePixels(canvas) {
  const sample = document.createElement("canvas");
  sample.width = 64;
  sample.height = 64;
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, 64, 64);
  const pixels = ctx.getImageData(0, 0, 64, 64).data;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) return true;
  return false;
}

export async function createArtTexture(record, existing) {
  const svg = SVG_FILE.test(record.file);
  const image = await decodedImage(record, existing);
  const { width, height } = await imageSize(record, image);
  if (!(width > 0 && height > 0)) throw imageError(svg ? "SVG_SIZE_FAILED" : "IMAGE_SIZE_FAILED", record);
  const reduction = Math.min(1, 2048 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * reduction));
  canvas.height = Math.max(1, Math.round(height * reduction));
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw imageError(svg ? "SVG_CANVAS_FAILED" : "IMAGE_CANVAS_FAILED", record);
  const sourceWidth = image.naturalWidth || width;
  const sourceHeight = image.naturalHeight || height;
  const contain = Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight);
  const drawWidth = sourceWidth * contain;
  const drawHeight = sourceHeight * contain;
  try {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, (canvas.width - drawWidth) / 2, (canvas.height - drawHeight) / 2, drawWidth, drawHeight);
    if (svg && !hasVisiblePixels(canvas)) throw imageError("SVG_RASTER_EMPTY", record);
  } catch (cause) {
    if (cause?.code === "SVG_RASTER_EMPTY") throw cause;
    throw imageError(svg ? "SVG_CANVAS_FAILED" : "IMAGE_CANVAS_FAILED", record, cause);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function createParticleSprite() {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot((x + .5 - size / 2) / (size / 2), (y + .5 - size / 2) / (size / 2));
      const a = Math.pow(Math.max(0, 1 - distance), 2.2);
      const index = (y * size + x) * 4;
      pixels[index] = 255;
      pixels[index + 1] = 255;
      pixels[index + 2] = 255;
      pixels[index + 3] = Math.round(a * 255);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

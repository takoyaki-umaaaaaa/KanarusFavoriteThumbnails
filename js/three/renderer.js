// 遷移と詳細が共有する唯一の WebGLRenderer。変更は両方の画質・コンテキスト寿命に影響します。
import * as THREE from "../vendor/three.module.js";

let renderer = null;
let contextLost = false;

export function getRenderer(host, width, height) {
  if (contextLost) throw new Error("webglcontextlost");
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = "shared-canvas";
    renderer.domElement.setAttribute("aria-hidden", "true");
    renderer.domElement.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      contextLost = true;
      window.dispatchEvent(new CustomEvent("douni:webgl-lost", { detail: { reason: "webglcontextlost" } }));
    });
  }
  if (renderer.domElement.parentElement !== host) host.append(renderer.domElement);
  renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  return renderer;
}

export function peekRenderer() {
  return renderer;
}

export function parkRenderer() {
  renderer?.domElement.remove();
}

export function rendererLost() {
  return contextLost;
}

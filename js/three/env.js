// 三つの窓を描いた静止環境と方向光を作ります。変更はガラス板に滑る反射の形に影響します。
import * as THREE from "../vendor/three.module.js";

function roundedWindow(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function paintWindow(ctx, centerX, centerY, width, height, radius, from, to, blur) {
  const x = centerX * 1024 - width / 2;
  const y = centerY * 512 - height / 2;
  const light = ctx.createLinearGradient(x, y, x + width, y + height);
  light.addColorStop(0, from);
  light.addColorStop(1, to);
  ctx.save();
  ctx.shadowColor = from;
  ctx.shadowBlur = blur;
  roundedWindow(ctx, x, y, width, height, radius);
  ctx.fillStyle = light;
  ctx.fill();
  ctx.restore();
  roundedWindow(ctx, x, y, width, height, radius);
  ctx.fillStyle = light;
  ctx.fill();
}

export function createEnvironmentSource() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d", { alpha: false });
  const sky = ctx.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, "#F6EEDF");
  sky.addColorStop(.52, "#DCE8EF");
  sky.addColorStop(1, "#16263C");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 512);
  // 三つとも正面反射域 x=0.34〜0.66 の内側。ハローも矩形の影で、中心からの放射にはしない。
  paintWindow(ctx, .50, .42, 240, 150, 8, "#FFFFFF", "#FFF6E8", 40);
  paintWindow(ctx, .38, .36, 120, 90, 7, "#EAF4FF", "#EAF4FF", 24);
  paintWindow(ctx, .60, .30, 70, 46, 5, "#FFE9C4", "#FFE9C4", 16);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  return texture;
}

export function createLights(scene) {
  const ambient = new THREE.AmbientLight(0xfff6e8, .45);
  const key = new THREE.DirectionalLight(0xfff4e2, .70);
  const fill = new THREE.DirectionalLight(0xbfd8e8, .30);
  const rim = new THREE.DirectionalLight(0xe8d9b0, .50);
  rim.position.set(-.8, .5, -1);
  scene.add(ambient, key, fill, rim);
  function update(nx, ny) {
    key.position.set(-1.2 + nx * .5, 1.1 - ny * .4, 1.6);
    fill.position.set(1.4 + nx * .4, -.9 - ny * .3, 1.4);
  }
  update(0, 0);
  return { update, dispose: () => scene.remove(ambient, key, fill, rim) };
}

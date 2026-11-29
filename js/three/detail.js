// 窓の物理反射をもつ一枚のガラス板・傾き・星屑。変更は詳細の質感とポインタ追従に影響します。
import * as THREE from "../vendor/three.module.js";
import { CONFIG, getDetailTilt, getPressTilt } from "../config.js";
import { detailCanvasBox, headerSafeShift } from "../stage.js";
import { createEnvironmentSource, createLights } from "./env.js";
import { createArtTexture, createParticleSprite } from "./texture.js";
import { getRenderer } from "./renderer.js";

const FOV = 38;
const COLORS = [
  [228 / 255, 206 / 255, 155 / 255],
  [143 / 255, 191 / 255, 208 / 255],
  [201 / 255, 183 / 255, 222 / 255],
  [1, 252 / 255, 245 / 255]
];
const clamp = value => Math.max(-1, Math.min(1, value));
const easeOutQuint = value => 1 - (1 - value) ** 5;
const lerp = (start, end, amount) => start + (end - start) * amount;

export function getMaxTilt(coarse = matchMedia("(pointer: coarse)").matches, aspect = Infinity) {
  return getDetailTilt(aspect, coarse);
}

function randomSource(seed = 73) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function makeStars(count, sprite, aspect) {
  const random = randomSource();
  const positions = new Float32Array(count * 3);
  const tint = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const periods = new Float32Array(count);
  const alpha = new Float32Array(count);
  const velocity = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    let x = (random() * 2 - 1) * .95;
    const y = (random() * 2 - 1) * .65;
    const z = (random() * 2 - 1) * .45;
    if (Math.abs(x) < .56 && Math.abs(y) < .5 / aspect + .06) x = (x < 0 ? -1 : 1) * (.56 + random() * .36);
    const offset = index * 3;
    positions[offset] = x;
    positions[offset + 1] = y;
    positions[offset + 2] = z;
    const color = COLORS[index % COLORS.length];
    tint.set(color, offset);
    sizes[index] = .008 + random() * .016;
    phases[index] = random() * Math.PI * 2;
    periods[index] = 3 + random() * 3;
    alpha[index] = .49 + random() * .12;
    const speed = .02 + random() * .04;
    const direction = random() * Math.PI * 2;
    velocity[offset] = Math.cos(direction) * speed;
    velocity[offset + 1] = Math.sin(direction) * speed;
    velocity[offset + 2] = (random() - .5) * speed * .4;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aTint", new THREE.BufferAttribute(tint, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute("aPeriod", new THREE.BufferAttribute(periods, 1));
  geometry.setAttribute("aAlpha", new THREE.BufferAttribute(alpha, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { uSprite: { value: sprite }, uTime: { value: 0 }, uScale: { value: 1 } },
    vertexShader: `
      attribute vec3 aTint;
      attribute float aSize;
      attribute float aPhase;
      attribute float aPeriod;
      attribute float aAlpha;
      uniform float uTime;
      uniform float uScale;
      varying vec3 vTint;
      varying float vAlpha;
      void main() {
        vTint = aTint;
        vAlpha = clamp(aAlpha + .14 * sin(uTime * 6.28318530718 / aPeriod + aPhase), .35, .75);
        vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * positionInView;
        gl_PointSize = min(38.0, aSize * uScale / max(.1, -positionInView.z));
      }
    `,
    fragmentShader: `
      uniform sampler2D uSprite;
      varying vec3 vTint;
      varying float vAlpha;
      void main() {
        vec4 grain = texture2D(uSprite, gl_PointCoord);
        gl_FragColor = vec4(vTint, grain.a * vAlpha);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geometry, material);
  function update(dt, now, nx, ny) {
    for (let index = 0; index < count; index++) {
      const offset = index * 3;
      positions[offset] += velocity[offset] * dt;
      positions[offset + 1] += velocity[offset + 1] * dt;
      positions[offset + 2] += velocity[offset + 2] * dt;
      if (positions[offset] > .95) positions[offset] = -.95;
      if (positions[offset] < -.95) positions[offset] = .95;
      if (positions[offset + 1] > .65) positions[offset + 1] = -.65;
      if (positions[offset + 1] < -.65) positions[offset + 1] = .65;
      if (positions[offset + 2] > .45) positions[offset + 2] = -.45;
      if (positions[offset + 2] < -.45) positions[offset + 2] = .45;
    }
    geometry.attributes.position.needsUpdate = true;
    material.uniforms.uTime.value = now / 1000;
    points.position.set(-nx * .025, -ny * .02, 0);
  }
  return { points, geometry, material, update };
}

function makeEdge(width, height, pixelWidth) {
  const material = new THREE.MeshBasicMaterial({
    color: 0xfffcf5, transparent: true, opacity: .14,
    blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    toneMapped: false
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  const group = new THREE.Group();
  for (const [x, y, w, h] of [
    [0, height / 2, width, pixelWidth], [0, -height / 2, width, pixelWidth],
    [-width / 2, 0, pixelWidth, height], [width / 2, 0, pixelWidth, height]
  ]) {
    const strip = new THREE.Mesh(geometry, material);
    strip.position.set(x, y, .002);
    strip.scale.set(w, h, 1);
    group.add(strip);
  }
  return { group, geometry, material };
}

export async function createDetailScene({ record, stage, image, box, art, signal }) {
  const map = await createArtTexture(record, image);
  if (signal?.aborted) { map.dispose(); throw new DOMException("aborted", "AbortError"); }
  const aspect = record.width / record.height;
  const host = stage.querySelector(".stage__canvas-host");
  const topbar = stage.closest(".detail")?.querySelector(".detail__topbar");
  if (!host) { map.dispose(); throw new Error("detail canvas host missing"); }
  function placeCanvas(view) {
    host.style.setProperty("--canvas-left", `${-view.pad}px`);
    host.style.setProperty("--canvas-top", `${-view.pad}px`);
    host.style.setProperty("--canvas-width", `${view.w}px`);
    host.style.setProperty("--canvas-height", `${view.h}px`);
  }
  const firstView = detailCanvasBox(box, art, getMaxTilt(matchMedia("(pointer: coarse)").matches, aspect), CONFIG);
  placeCanvas(firstView);
  let renderer;
  try { renderer = getRenderer(host, firstView.w, firstView.h); }
  catch (error) { map.dispose(); throw error; }
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, firstView.w / firstView.h, .01, 50);
  let source;
  let pmrem;
  let envTarget;
  try {
    source = createEnvironmentSource();
    pmrem = new THREE.PMREMGenerator(renderer);
    envTarget = pmrem.fromEquirectangular(source);
  } catch (error) {
    source?.dispose();
    pmrem?.dispose();
    envTarget?.dispose();
    map.dispose();
    throw error;
  }
  const envMap = envTarget.texture;
  pmrem.dispose();
  source.dispose();
  const material = new THREE.MeshPhysicalMaterial({
    map, roughness: .34, metalness: 0.0,
    clearcoat: 1.0, clearcoatRoughness: .14,
    envMap, envMapIntensity: .55,
    ior: 1.5, specularIntensity: .60, specularColor: 0xfff6e8
  });
  const geometry = new THREE.PlaneGeometry(1, 1 / aspect);
  const plate = new THREE.Mesh(geometry, material);
  const group = new THREE.Group();
  group.position.z = .05;
  group.add(plate);
  const edge = makeEdge(1, 1 / aspect, 1.5 / art.w);
  group.add(edge.group);
  scene.add(group);
  const lights = createLights(scene);
  const sprite = createParticleSprite();
  const stars = makeStars(matchMedia("(pointer: coarse)").matches ? CONFIG.effects.stars.mobile : CONFIG.effects.stars.desktop, sprite, aspect);
  scene.add(stars.points);

  const current = { rx: 0, ry: 0, nx: 0, ny: 0 };
  const target = { rx: 0, ry: 0, nx: 0, ny: 0 };
  let release = null;
  let touchStartX = null;
  let raf = 0;
  let last = 0;
  let running = false;
  let disposed = false;
  let slowFrames = 0;
  let viewSize = firstView;
  let artOffset = { left: art.left - box.left, top: art.top - box.top, w: art.w, h: art.h };

  function resize(nextBox, nextArt) {
    const view = detailCanvasBox(nextBox, nextArt, getMaxTilt(matchMedia("(pointer: coarse)").matches, aspect), CONFIG);
    viewSize = view;
    placeCanvas(view);
    getRenderer(host, view.w, view.h);
    camera.aspect = view.w / view.h;
    // 大きな透明キャンバスでも、静止時の板は同じ artRect のピクセルに投影する。
    const distance = view.h / (2 * Math.tan(FOV * Math.PI / 360) * nextArt.w);
    camera.position.set(0, 0, distance + .05);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    artOffset = { left: nextArt.left - nextBox.left, top: nextArt.top - nextBox.top, w: nextArt.w, h: nextArt.h };
    const lineWidth = 1.5 / nextArt.w;
    for (const [index, strip] of edge.group.children.entries()) {
      if (index < 2) strip.scale.y = lineWidth;
      else strip.scale.x = lineWidth;
    }
    stars.material.uniforms.uScale.value = view.h * renderer.getPixelRatio() / (2 * Math.tan(FOV * Math.PI / 360));
  }

  function releaseTilt() {
    target.rx = target.ry = target.nx = target.ny = 0;
    release = { started: performance.now(), from: { ...current } };
  }

  function onPointerDown(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = event.clientX;
    stage.removeAttribute("data-dragged");
  }
  function onPointerMove(event) {
    if (event.pointerType === "touch") {
      if (touchStartX === null || Math.abs(event.clientX - touchStartX) <= 24) return;
      stage.dataset.dragged = "true";
    }
    const rect = stage.getBoundingClientRect();
    const nx = clamp((event.clientX - rect.left - artOffset.left) / artOffset.w * 2 - 1);
    const ny = clamp((event.clientY - rect.top - artOffset.top) / artOffset.h * 2 - 1);
    const pressed = getPressTilt(nx, ny, aspect, matchMedia("(pointer: coarse)").matches);
    target.ry = pressed.ry * Math.PI / 180;
    target.rx = pressed.rx * Math.PI / 180;
    target.nx = nx;
    target.ny = ny;
    release = null;
  }
  function onPointerUp(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = null;
    releaseTilt();
    setTimeout(() => stage.removeAttribute("data-dragged"), 0);
  }
  function onVisibility() {
    if (document.hidden) {
      running = false;
      cancelAnimationFrame(raf);
    } else if (!disposed) start();
  }

  function keepBelowHeader(pressure) {
    if (pressure < .001) return;
    const bounds = stage.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > innerHeight) return;
    const cosX = Math.cos(current.rx);
    const sinX = Math.sin(current.rx);
    const sinY = Math.sin(current.ry);
    const focal = viewSize.h / (2 * Math.tan(FOV * Math.PI / 360));
    let projectedTop = Infinity;
    const corners = [];
    for (const x of [-.5, .5]) {
      for (const y of [-.5 / aspect, .5 / aspect]) {
        const turnedZ = -x * sinY;
        const turnedY = y * cosX - turnedZ * sinX;
        const depth = y * sinX + turnedZ * cosX;
        const pixelsPerUnit = focal / (camera.position.z - group.position.z - depth);
        const top = bounds.top + bounds.height / 2 - (turnedY + group.position.y) * pixelsPerUnit;
        projectedTop = Math.min(projectedTop, top);
        corners.push({ top, pixelsPerUnit });
      }
    }
    const headerBottom = topbar?.getBoundingClientRect().bottom || CONFIG.stage.headerH;
    if (!headerSafeShift(projectedTop, bounds.top, bounds.height, innerHeight, CONFIG, headerBottom)) return;
    const safeTop = headerBottom + CONFIG.effects.detailSafeGap;
    const worldShift = Math.max(0, ...corners.map(corner => (safeTop - corner.top) / corner.pixelsPerUnit));
    group.position.y -= worldShift;
  }

  function tick() {
    if (!running || disposed) return;
    const now = performance.now();
    const dt = Math.min(.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (release) {
      const progress = Math.min(1, (now - release.started) / 600);
      const eased = easeOutQuint(progress);
      for (const key of Object.keys(current)) current[key] = lerp(release.from[key], 0, eased);
      if (progress === 1) release = null;
    } else {
      const k = 1 - Math.pow(.001, dt);
      for (const key of Object.keys(current)) current[key] += (target[key] - current[key]) * k;
    }
    group.rotation.x = current.rx;
    group.rotation.y = current.ry;
    const pressure = Math.max(Math.abs(current.nx), Math.abs(current.ny));
    group.position.set(current.nx * .04, current.ny * .03 / aspect,
      .05 - pressure * CONFIG.effects.detailPressDepth);
    keepBelowHeader(pressure);
    edge.material.opacity = .14 + .12 * Math.max(Math.abs(current.nx), Math.abs(current.ny));
    lights.update(current.nx, current.ny);
    stars.update(dt, now, current.nx, current.ny);
    if (CONFIG.effects.adaptiveQuality && dt > 1 / 30) slowFrames++;
    else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames >= 20) stars.geometry.setDrawRange(0, Math.ceil(stars.geometry.attributes.position.count / 2));
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  }

  function start() {
    if (disposed || running || document.hidden) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    running = false;
    cancelAnimationFrame(raf);
    stage.removeEventListener("pointermove", onPointerMove);
    stage.removeEventListener("pointerleave", releaseTilt);
    stage.removeEventListener("pointerdown", onPointerDown);
    stage.removeEventListener("pointerup", onPointerUp);
    stage.removeEventListener("pointercancel", onPointerUp);
    document.removeEventListener("visibilitychange", onVisibility);
    scene.remove(group, stars.points);
    lights.dispose();
    geometry.dispose();
    material.dispose();
    map.dispose();
    edge.geometry.dispose();
    edge.material.dispose();
    stars.geometry.dispose();
    stars.material.dispose();
    sprite.dispose();
    envTarget.dispose();
  }

  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerleave", releaseTilt);
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerUp);
  document.addEventListener("visibilitychange", onVisibility);
  resize(box, art);
  renderer.render(scene, camera);
  return { start, dispose, resize, material, envMap, map, renderer, getMaxTilt };
}

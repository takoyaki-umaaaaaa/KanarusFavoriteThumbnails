// 一枚の板を前後二面で回し、四辺の粒子と公転する帯をステージへ運びます。変更は開封の全フレームに影響します。
import * as THREE from "../vendor/three.module.js";
import { CONFIG } from "../config.js";
import { imageUrl } from "../data.js";
import { stageBox } from "../stage.js";
import { createArtTexture, createParticleSprite } from "./texture.js";
import { getRenderer } from "./renderer.js";

const FOV = 38;
const COLORS = [0xe4ce9b, 0x8fbfd0, 0xc9b7de, 0xfffcf5];
const SIZES = [6, 10, 14, 18];
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const lerp = (from, to, value) => from + (to - from) * value;
const easeOutCubic = value => 1 - (1 - value) ** 3;
const easeInOutCubic = value => value < .5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;

function frameAt(ms, source, goal) {
  const floated = {
    cx: source.left + source.w / 2,
    cy: source.top + source.h / 2 - 6,
    w: source.w * 1.04, h: source.h * 1.04
  };
  if (ms <= 80) {
    const t = clamp(ms / 80);
    const scale = 1 + .04 * t;
    return {
      cx: floated.cx, cy: source.top + source.h / 2 - 6 * t,
      w: source.w * scale, h: source.h * scale,
      angle: 0, roll: 0, z: 0
    };
  }
  if (ms < 520) {
    const t = clamp((ms - 80) / 440);
    const travel = easeOutCubic(t);
    const overshoot = 1 + .06 * Math.sin(Math.PI * t);
    return {
      cx: lerp(floated.cx, goal.left + goal.w / 2, travel),
      cy: lerp(floated.cy, goal.top + goal.h / 2, travel),
      w: lerp(floated.w, goal.w, travel) * overshoot,
      h: lerp(floated.h, goal.h, travel) * overshoot,
      angle: Math.PI * 2 * t ** .85,
      roll: .12 * Math.sin(Math.PI * t),
      z: 120 * Math.sin(Math.PI * t)
    };
  }
  return {
    cx: goal.left + goal.w / 2, cy: goal.top + goal.h / 2,
    w: goal.w, h: goal.h, angle: Math.PI * 2, roll: 0, z: 0
  };
}

function positionPanel(panel, frame, vw, vh) {
  panel.position.set(frame.cx - vw / 2, vh / 2 - frame.cy, frame.z);
  panel.scale.set(frame.w, frame.h, 1);
  panel.rotation.y = frame.angle;
  panel.rotation.z = frame.roll;
}

function platePair(imageMap, mirroredMap, opacity, geometry, lineGeometry) {
  const group = new THREE.Group();
  group.rotation.order = "ZYX";
  const frontMaterial = new THREE.MeshBasicMaterial({
    map: imageMap, side: THREE.FrontSide, transparent: opacity < 1,
    opacity, depthWrite: opacity === 1, toneMapped: false
  });
  const backMaterial = new THREE.MeshBasicMaterial({
    map: mirroredMap, side: THREE.FrontSide, transparent: opacity < 1,
    opacity, depthWrite: opacity === 1, toneMapped: false
  });
  const front = new THREE.Mesh(geometry, frontMaterial);
  const back = new THREE.Mesh(geometry, backMaterial);
  front.position.z = .001;
  back.position.z = -.001;
  back.rotation.y = Math.PI;
  const lineMaterial = new THREE.LineBasicMaterial({
    color: 0xe4ce9b, transparent: true, opacity: opacity === 1 ? .9 : .10,
    depthTest: false, toneMapped: false
  });
  const rim = new THREE.LineSegments(lineGeometry, lineMaterial);
  group.add(front, back, rim);
  return { group, materials: [frontMaterial, backMaterial, lineMaterial] };
}

function makeOutline() {
  const points = [
    -.5, -.5, .004, .5, -.5, .004,
    .5, -.5, .004, .5, .5, .004,
    .5, .5, .004, -.5, .5, .004,
    -.5, .5, .004, -.5, -.5, .004
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  return geometry;
}

function hash(index) {
  const value = Math.sin((index + 1) * 127.1) * 43758.5453;
  return value - Math.floor(value);
}

function pointOnPlate(frame, edge, amount, vw, vh) {
  const x = edge === 0 ? (amount - .5) * frame.w : edge === 1 ? frame.w / 2 : edge === 2 ? (.5 - amount) * frame.w : -frame.w / 2;
  const y = edge === 0 ? frame.h / 2 : edge === 1 ? (.5 - amount) * frame.h : edge === 2 ? -frame.h / 2 : (amount - .5) * frame.h;
  const nx = edge === 1 ? 1 : edge === 3 ? -1 : 0;
  const ny = edge === 0 ? 1 : edge === 2 ? -1 : 0;
  const cy = Math.cos(frame.angle), sy = Math.sin(frame.angle);
  const cz = Math.cos(frame.roll), sz = Math.sin(frame.roll);
  const turnedX = x * cy;
  const turnedNormalX = nx * cy;
  return {
    point: new THREE.Vector3(
      frame.cx - vw / 2 + turnedX * cz - y * sz,
      vh / 2 - frame.cy + turnedX * sz + y * cz,
      frame.z - x * sy
    ),
    normal: new THREE.Vector3(
      turnedNormalX * cz - ny * sz,
      turnedNormalX * sz + ny * cz,
      -nx * sy
    ).normalize()
  };
}

function ringPoint(goal, edge, amount, vw, vh) {
  const x = edge === 0 ? goal.left + goal.w * amount : edge === 1 ? goal.left + goal.w : edge === 2 ? goal.left + goal.w * (1 - amount) : goal.left;
  const y = edge === 0 ? goal.top : edge === 1 ? goal.top + goal.h * amount : edge === 2 ? goal.top + goal.h : goal.top + goal.h * (1 - amount);
  return new THREE.Vector3(x - vw / 2, vh / 2 - y, 0);
}

function makeParticles(scene, sprite, source, goal, vw, vh) {
  const total = matchMedia("(pointer: coarse)").matches ? CONFIG.effects.particles.mobile : CONFIG.effects.particles.desktop;
  const bins = SIZES.map(size => ({ size, members: [] }));
  for (let index = 0; index < total; index++) bins[Math.floor(index / 4) % bins.length].members.push(index);
  for (const bin of bins) {
    const count = bin.members.length;
    bin.positions = new Float32Array(count * 3);
    bin.colors = new Float32Array(count * 3);
    bin.geometry = new THREE.BufferGeometry();
    bin.geometry.setAttribute("position", new THREE.BufferAttribute(bin.positions, 3).setUsage(THREE.DynamicDrawUsage));
    bin.geometry.setAttribute("color", new THREE.BufferAttribute(bin.colors, 3).setUsage(THREE.DynamicDrawUsage));
    bin.material = new THREE.PointsMaterial({
      size: bin.size, sizeAttenuation: true, map: sprite,
      vertexColors: true, transparent: true, opacity: .85,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      toneMapped: false
    });
    bin.points = new THREE.Points(bin.geometry, bin.material);
    scene.add(bin.points);
  }
  const born = Array.from({ length: total }, (_, index) => {
    const time = 160 + (index + .5) / total * 100;
    const edge = index % 4;
    const amount = .04 + hash(index + 101) * .92;
    const origin = pointOnPlate(frameAt(time, source, goal), edge, amount, vw, vh);
    return {
      time, edge, amount, origin: origin.point, normal: origin.normal,
      speed: 200 + hash(index + 211) * 160,
      lateral: (hash(index + 307) - .5) * 65,
      color: new THREE.Color(COLORS[index % COLORS.length]),
      destination: ringPoint(goal, edge, amount, vw, vh)
    };
  });
  const step = new THREE.Vector3();
  function update(ms, limit = total) {
    const converge = easeInOutCubic(clamp((ms - 520) / 180));
    for (const bin of bins) {
      for (let local = 0; local < bin.members.length; local++) {
        const index = bin.members[local];
        const particle = born[index];
        const age = ms - particle.time;
        const offset = local * 3;
        if (age < 0 || age > 520 || index >= limit) {
          bin.positions[offset] = 0;
          bin.positions[offset + 1] = 0;
          bin.positions[offset + 2] = -10000;
          bin.colors[offset] = bin.colors[offset + 1] = bin.colors[offset + 2] = 0;
          continue;
        }
        const seconds = age / 1000;
        const normal = particle.normal;
        const lateralX = -normal.y;
        const lateralY = normal.x;
        step.set(
          particle.origin.x + normal.x * particle.speed * seconds + lateralX * particle.lateral * seconds,
          particle.origin.y + normal.y * particle.speed * seconds + lateralY * particle.lateral * seconds - .5 * 40 * seconds ** 2,
          particle.origin.z + normal.z * particle.speed * seconds * .35
        );
        step.lerp(particle.destination, converge);
        bin.positions[offset] = step.x;
        bin.positions[offset + 1] = step.y;
        bin.positions[offset + 2] = step.z;
        const fade = 1 - age / 520;
        bin.colors[offset] = particle.color.r * fade;
        bin.colors[offset + 1] = particle.color.g * fade;
        bin.colors[offset + 2] = particle.color.b * fade;
      }
      bin.geometry.attributes.position.needsUpdate = true;
      bin.geometry.attributes.color.needsUpdate = true;
    }
  }
  function dispose() {
    for (const bin of bins) {
      scene.remove(bin.points);
      bin.geometry.dispose();
      bin.material.dispose();
    }
  }
  return { update, dispose, total };
}

function makeBands(scene) {
  const geometry = new THREE.PlaneGeometry(220, 18);
  const material = new THREE.MeshBasicMaterial({
    color: 0xe4ce9b, transparent: true, opacity: .19,
    side: THREE.DoubleSide, depthWrite: false, toneMapped: false
  });
  const bands = Array.from({ length: 8 }, () => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  });
  function update(ms, frame, vw, vh) {
    const active = ms >= 260 && ms <= 460;
    const orbit = clamp((ms - 260) / 200) * .42;
    for (const [index, band] of bands.entries()) {
      band.visible = active;
      if (!active) continue;
      const angle = index * Math.PI / 4 + orbit;
      const rx = frame.w / 2 + 125;
      const ry = frame.h / 2 + 90;
      band.position.set(frame.cx - vw / 2 + rx * Math.cos(angle), vh / 2 - frame.cy - ry * Math.sin(angle), frame.z - 20);
      band.rotation.z = Math.atan2(-ry * Math.cos(angle), -rx * Math.sin(angle));
    }
  }
  function dispose() {
    for (const band of bands) scene.remove(band);
    geometry.dispose();
    material.dispose();
  }
  return { update, dispose };
}

export async function createOpening({ record, image, source, goal, overlay, frameSvg, frameLine, handoff, handoffArt, signal, onHandoff }) {
  const vw = innerWidth;
  const vh = innerHeight;
  const duration = CONFIG.effects.openingDurationMs;
  const map = await createArtTexture(record, image);
  if (signal?.aborted) { map.dispose(); throw new DOMException("aborted", "AbortError"); }
  let renderer;
  try { renderer = getRenderer(overlay, vw, vh); }
  catch (error) { map.dispose(); throw error; }
  const camera = new THREE.PerspectiveCamera(FOV, vw / vh, 1, 10000);
  const distance = (vh / 2) / Math.tan(19 * Math.PI / 180);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  const scene = new THREE.Scene();
  const mirroredMap = map.clone();
  mirroredMap.repeat.x = -1;
  mirroredMap.wrapS = THREE.RepeatWrapping;
  mirroredMap.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const outlineGeometry = makeOutline();
  const plate = platePair(map, mirroredMap, 1, geometry, outlineGeometry);
  const echoes = [platePair(map, mirroredMap, .10, geometry, outlineGeometry), platePair(map, mirroredMap, .10, geometry, outlineGeometry)];
  scene.add(echoes[0].group, echoes[1].group, plate.group);
  const sprite = createParticleSprite();
  const particles = makeParticles(scene, sprite, source, goal, vw, vh);
  const bands = makeBands(scene);
  const stage = stageBox(vw, vh, CONFIG);
  const perimeter = 2 * (stage.w + stage.h);
  frameSvg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
  for (const [attribute, value] of Object.entries({ x: stage.left, y: stage.top, width: stage.w, height: stage.h })) frameLine.setAttribute(attribute, value);
  frameLine.setAttribute("stroke-dasharray", String(perimeter));
  frameLine.style.strokeDashoffset = String(perimeter);
  frameLine.style.transition = "none";
  handoff.style.setProperty("--handoff-left", `${goal.left}px`);
  handoff.style.setProperty("--handoff-top", `${goal.top}px`);
  handoff.style.setProperty("--handoff-w", `${goal.w}px`);
  handoff.style.setProperty("--handoff-h", `${goal.h}px`);
  handoffArt.src = image?.currentSrc || image?.src || imageUrl(record);
  handoffArt.alt = "";
  handoff.hidden = true;

  let raf = 0;
  let timer = 0;
  let disposed = false;
  let settled = false;
  let slowFrames = 0;
  let last = performance.now();
  const started = last;
  let resolveDone;
  const done = new Promise(resolve => { resolveDone = resolve; });

  function disposeScene() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    particles.dispose();
    bands.dispose();
    scene.remove(plate.group, echoes[0].group, echoes[1].group);
    for (const pair of [plate, ...echoes]) for (const material of pair.materials) material.dispose();
    geometry.dispose();
    outlineGeometry.dispose();
    sprite.dispose();
    mirroredMap.dispose();
    map.dispose();
  }

  function settle(status) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    window.removeEventListener("resize", finish);
    document.removeEventListener("visibilitychange", visibility);
    disposeScene();
    resolveDone({ status });
  }

  function handOff(instant) {
    if (settled) return;
    disposeScene();
    handoff.hidden = false;
    onHandoff(instant);
    if (instant) { settle("skip"); return; }
    frameLine.style.transition = "stroke-dashoffset 40ms linear";
    frameLine.style.strokeDashoffset = "0";
    overlay.classList.add("is-fading");
    timer = setTimeout(() => settle("complete"), duration * (100 / 800));
  }

  function finish() { handOff(true); }
  function cancel() { settle("cancel"); }
  function visibility() { if (document.hidden) finish(); }

  function tick() {
    if (settled || disposed) return;
    const now = performance.now();
    const elapsed = clamp((now - started) / duration) * 800;
    if (elapsed >= 700) { handOff(false); return; }
    const frame = frameAt(elapsed, source, goal);
    positionPanel(plate.group, frame, vw, vh);
    for (const [index, echo] of echoes.entries()) {
      echo.group.visible = elapsed > 80 && elapsed < 520;
      if (echo.group.visible) positionPanel(echo.group, frameAt(Math.max(80, elapsed - (index + 1) * 24), source, goal), vw, vh);
    }
    bands.update(elapsed, frame, vw, vh);
    const dt = now - last;
    last = now;
    if (CONFIG.effects.adaptiveQuality && dt > 1000 / 30) slowFrames++;
    else slowFrames = Math.max(0, slowFrames - 1);
    particles.update(elapsed, slowFrames >= 20 ? Math.ceil(particles.total / 2) : particles.total);
    frameLine.style.strokeDashoffset = String(perimeter * (1 - clamp((elapsed - 620) / 120)));
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  }

  signal?.addEventListener("abort", cancel, { once: true });
  window.addEventListener("resize", finish, { once: true });
  document.addEventListener("visibilitychange", visibility);
  tick();
  return { done, finish, cancel, renderer };
}

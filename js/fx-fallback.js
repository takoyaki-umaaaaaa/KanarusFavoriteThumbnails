// WebGL が使えないときの板のFLIP・四辺の粒子と、詳細のCSS傾き。変更は劣化時の演出にだけ影響します。
import { CONFIG, getDetailTilt, getPressTilt } from "./config.js";
import { imageUrl } from "./data.js";
import { artRect, detailCanvasBox, headerSafeShift, stageBox } from "./stage.js";

const COLORS = ["#E4CE9B", "#8FBFD0", "#C9B7DE", "#FFFCF5"];
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const lerp = (start, end, value) => start + (end - start) * value;
const easeInOutCubic = value => value < .5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;

function hash(index) {
  const value = Math.sin((index + 1) * 127.1) * 43758.5453;
  return value - Math.floor(value);
}

function onEdge(box, edge, amount) {
  if (edge === 0) return { x: box.left + box.w * amount, y: box.top };
  if (edge === 1) return { x: box.left + box.w, y: box.top + box.h * amount };
  if (edge === 2) return { x: box.left + box.w * (1 - amount), y: box.top + box.h };
  return { x: box.left, y: box.top + box.h * (1 - amount) };
}

export function playCssOpening({ record, source, goal, overlay, host, frameSvg, frameLine, handoff, handoffArt, signal, onHandoff }) {
  const duration = CONFIG.effects.openingDurationMs;
  const vw = innerWidth;
  const vh = innerHeight;
  const panel = document.createElement("div");
  panel.className = "fx-fallback__panel";
  panel.style.setProperty("--fallback-left", `${source.left}px`);
  panel.style.setProperty("--fallback-top", `${source.top}px`);
  panel.style.setProperty("--fallback-w", `${source.w}px`);
  panel.style.setProperty("--fallback-h", `${source.h}px`);
  const art = document.createElement("img");
  art.src = imageUrl(record);
  art.alt = "";
  panel.append(art);
  const canvas = document.createElement("canvas");
  canvas.className = "fx-fallback__particles";
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  const context = canvas.getContext("2d");
  if (context) context.scale(dpr, dpr);
  else console.warn("[opening] Canvas2D が使えないため、粒子なしのCSS板で続行します。");
  host.replaceChildren(panel, canvas);
  const dx = goal.left + goal.w / 2 - source.left - source.w / 2;
  const dy = goal.top + goal.h / 2 - source.top - source.h / 2;
  const sx = goal.w / source.w;
  const sy = goal.h / source.h;
  let animation;
  if (typeof panel.animate === "function") {
    animation = panel.animate([
      { transform: "translate3d(0px,0px,0px) rotateY(0deg) scale(1,1)", offset: 0 },
      { transform: "translate3d(0px,-6px,0px) rotateY(0deg) scale(1.04,1.04)", offset: .1 },
      { transform: `translate3d(${dx}px,${dy}px,0px) rotateY(360deg) scale(${sx * 1.06},${sy * 1.06})`, offset: .65 },
      { transform: `translate3d(${dx}px,${dy}px,0px) rotateY(360deg) scale(${sx},${sy})`, offset: .875 },
      { transform: `translate3d(${dx}px,${dy}px,0px) rotateY(360deg) scale(${sx},${sy})`, offset: 1 }
    ], { duration, easing: "cubic-bezier(.22,.61,.36,1)", fill: "forwards" });
  } else {
    for (const [key, value] of Object.entries({
      "--fallback-dx": `${dx}px`, "--fallback-dy": `${dy}px`,
      "--fallback-sx": sx, "--fallback-sy": sy,
      "--fallback-overshoot-x": sx * 1.06, "--fallback-overshoot-y": sy * 1.06
    })) panel.style.setProperty(key, value);
    panel.style.animationDuration = `${duration}ms`;
    panel.classList.add("fx-fallback__animated");
    animation = { cancel: () => panel.classList.remove("fx-fallback__animated") };
  }
  const box = stageBox(vw, vh, CONFIG);
  const perimeter = 2 * (box.w + box.h);
  frameSvg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
  for (const [attribute, value] of Object.entries({ x: box.left, y: box.top, width: box.w, height: box.h })) frameLine.setAttribute(attribute, value);
  frameLine.setAttribute("stroke-dasharray", String(perimeter));
  frameLine.style.strokeDashoffset = String(perimeter);
  frameLine.style.transition = "none";
  handoff.style.setProperty("--handoff-left", `${goal.left}px`);
  handoff.style.setProperty("--handoff-top", `${goal.top}px`);
  handoff.style.setProperty("--handoff-w", `${goal.w}px`);
  handoff.style.setProperty("--handoff-h", `${goal.h}px`);
  handoffArt.src = imageUrl(record);
  handoffArt.alt = "";
  handoff.hidden = true;
  const particles = Array.from({ length: 40 }, (_, index) => {
    const edge = index % 4;
    const amount = .04 + hash(index + 101) * .92;
    return {
      born: 160 + (index + .5) / 40 * 100,
      origin: null, target: onEdge(goal, edge, amount),
      edge, amount, speed: 200 + hash(index + 211) * 160,
      lateral: (hash(index + 307) - .5) * 65,
      radius: 3 + hash(index + 409) * 6,
      color: COLORS[index % COLORS.length]
    };
  });

  let raf = 0;
  let timer = 0;
  let stopped = false;
  let handed = false;
  const started = performance.now();
  let resolveDone;
  const done = new Promise(resolve => { resolveDone = resolve; });

  function cleanup() {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    window.removeEventListener("resize", finish);
    document.removeEventListener("visibilitychange", visibility);
    animation.cancel();
    host.replaceChildren();
  }

  function settle(status) {
    if (stopped) return;
    stopped = true;
    cleanup();
    resolveDone({ status });
  }

  function handOff(instant) {
    if (stopped || handed) return;
    handed = true;
    cancelAnimationFrame(raf);
    context?.clearRect(0, 0, vw, vh);
    panel.hidden = true;
    handoff.hidden = false;
    onHandoff(instant);
    if (instant) { settle("skip"); return; }
    frameLine.style.transition = "stroke-dashoffset 40ms linear";
    frameLine.style.strokeDashoffset = "0";
    overlay.classList.add("is-fading");
    timer = setTimeout(() => settle("complete"), duration * (100 / 800));
  }

  function finish() { if (handed) settle("skip"); else handOff(true); }
  function cancel() { settle("cancel"); }
  function visibility() { if (document.hidden) finish(); }

  function draw(ms) {
    if (!context) return;
    context.clearRect(0, 0, vw, vh);
    const converge = easeInOutCubic(clamp((ms - 520) / 180));
    let board = null;
    for (const particle of particles) {
      const age = ms - particle.born;
      if (age < 0 || age > 520) continue;
      if (!particle.origin) {
        board ||= panel.getBoundingClientRect();
        particle.origin = onEdge({ left: board.left, top: board.top, w: board.width, h: board.height }, particle.edge, particle.amount);
      }
      const seconds = age / 1000;
      const nx = particle.edge === 1 ? 1 : particle.edge === 3 ? -1 : 0;
      const ny = particle.edge === 0 ? -1 : particle.edge === 2 ? 1 : 0;
      const x = particle.origin.x + nx * particle.speed * seconds - ny * particle.lateral * seconds;
      const y = particle.origin.y + ny * particle.speed * seconds + nx * particle.lateral * seconds + .5 * 40 * seconds ** 2;
      context.globalAlpha = .85 * (1 - age / 520);
      context.fillStyle = particle.color;
      context.beginPath();
      context.arc(lerp(x, particle.target.x, converge), lerp(y, particle.target.y, converge), particle.radius, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  function tick() {
    if (stopped || handed) return;
    const ms = clamp((performance.now() - started) / duration) * 800;
    if (ms >= 700) { handOff(false); return; }
    draw(ms);
    frameLine.style.strokeDashoffset = String(perimeter * (1 - clamp((ms - 620) / 120)));
    raf = requestAnimationFrame(tick);
  }

  signal?.addEventListener("abort", cancel, { once: true });
  window.addEventListener("resize", finish, { once: true });
  document.addEventListener("visibilitychange", visibility);
  tick();
  return { done, finish, cancel };
}

export function activateCssDetail(stage, record) {
  const coarse = matchMedia("(pointer: coarse)");
  const aspect = record.width / record.height;
  const topbar = stage.closest(".detail")?.querySelector(".detail__topbar");
  const configuredMinimum = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--detail-perspective"));
  const minimumPerspective = Number.isFinite(configuredMinimum) ? configuredMinimum : 0;
  let lastPerspective = 0;
  let touchStartX = null;
  function measureArt() {
    const rect = stage.getBoundingClientRect();
    const box = { left: rect.left, top: rect.top, w: rect.width, h: rect.height };
    const imageBox = artRect(box, aspect);
    const view = detailCanvasBox(box, imageBox, getDetailTilt(aspect, coarse.matches), CONFIG);
    const perspective = Math.max(minimumPerspective, view.h / (2 * Math.tan(19 * Math.PI / 180)));
    if (Math.abs(perspective - lastPerspective) > .01) {
      stage.style.setProperty("--detail-perspective", `${perspective}px`);
      lastPerspective = perspective;
    }
    return { imageBox, rect, perspective };
  }
  function reset() {
    for (const [name, value] of Object.entries({
      "--detail-rx": "0deg", "--detail-ry": "0deg", "--detail-press-z": "0px",
      "--detail-shift-x": "0px", "--detail-shift-y": "0px",
      "--detail-glare-x": "0%", "--detail-glare-y": "0%", "--detail-glare-opacity": "0"
    })) stage.style.setProperty(name, value);
  }
  function safetyShift(pressed, pressure, imageBox, rect, perspective, baseY, pushZ) {
    if (pressure < .001) return 0;
    const angleX = -pressed.rx * Math.PI / 180;
    const angleY = pressed.ry * Math.PI / 180;
    let projectedTop = Infinity;
    const corners = [];
    for (const x of [-imageBox.w / 2, imageBox.w / 2]) {
      for (const y of [-imageBox.h / 2, imageBox.h / 2]) {
        const turnedZ = -x * Math.sin(angleY);
        const turnedY = y * Math.cos(angleX) - turnedZ * Math.sin(angleX);
        const depth = y * Math.sin(angleX) + turnedZ * Math.cos(angleX);
        const scale = perspective / (perspective - depth - pushZ);
        const top = imageBox.top + imageBox.h / 2 + (turnedY + baseY) * scale;
        projectedTop = Math.min(projectedTop, top);
        corners.push({ top, scale });
      }
    }
    const headerBottom = topbar?.getBoundingClientRect().bottom || CONFIG.stage.headerH;
    if (!headerSafeShift(projectedTop, rect.top, rect.height, innerHeight, CONFIG, headerBottom)) return 0;
    const safeTop = headerBottom + CONFIG.effects.detailSafeGap;
    return Math.max(0, ...corners.map(corner => (safeTop - corner.top) / corner.scale));
  }
  function move(event) {
    if (coarse.matches && event.pointerType === "touch") {
      if (touchStartX === null || Math.abs(event.clientX - touchStartX) <= 24) return;
      stage.dataset.dragged = "true";
    }
    const { imageBox, rect, perspective } = measureArt();
    const nx = clamp((event.clientX - imageBox.left) / imageBox.w * 2 - 1, -1, 1);
    const ny = clamp((event.clientY - imageBox.top) / imageBox.h * 2 - 1, -1, 1);
    const pressed = getPressTilt(nx, ny, aspect, coarse.matches);
    stage.style.setProperty("--detail-ry", `${pressed.ry}deg`);
    // CSS は Y が下向き。Three の上向き Y で求めた X 回転だけ符号を反転する。
    stage.style.setProperty("--detail-rx", `${-pressed.rx}deg`);
    const pressure = Math.max(Math.abs(nx), Math.abs(ny));
    const pushZ = -pressure * CONFIG.effects.detailPressDepth * imageBox.w;
    const baseY = -ny * .03 * imageBox.h;
    const shiftY = safetyShift(pressed, pressure, imageBox, rect, perspective, baseY, pushZ);
    stage.style.setProperty("--detail-press-z", `${pushZ}px`);
    stage.style.setProperty("--detail-shift-x", `${nx * .04 * imageBox.w}px`);
    stage.style.setProperty("--detail-shift-y", `${baseY + shiftY}px`);
    stage.style.setProperty("--detail-glare-x", `${nx * 38}%`);
    stage.style.setProperty("--detail-glare-y", `${ny * 38}%`);
    stage.style.setProperty("--detail-glare-opacity", String(.25 + Math.abs(nx) * .30));
  }
  function down(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = event.clientX;
    stage.removeAttribute("data-dragged");
  }
  function up(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = null;
    reset();
    setTimeout(() => stage.removeAttribute("data-dragged"), 0);
  }
  stage.classList.add("is-css3d");
  measureArt();
  window.addEventListener("resize", measureArt);
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerleave", reset);
  stage.addEventListener("pointerdown", down);
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  return () => {
    window.removeEventListener("resize", measureArt);
    stage.style.removeProperty("--detail-perspective");
    stage.removeEventListener("pointermove", move);
    stage.removeEventListener("pointerleave", reset);
    stage.removeEventListener("pointerdown", down);
    stage.removeEventListener("pointerup", up);
    stage.removeEventListener("pointercancel", up);
    stage.classList.remove("is-css3d");
    reset();
  };
}

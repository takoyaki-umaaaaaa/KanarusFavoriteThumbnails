// データ・経路・一覧・開封・詳細・原寸を接続します。変更は画面全体の遷移と後始末に影響します。
import { CONFIG, getDetailTilt } from "./config.js";
import { imageUrl, loadCards } from "./data.js";
import { activateCssDetail, playCssOpening } from "./fx-fallback.js";
import { createLightbox } from "./lightbox.js";
import { bindListTilt } from "./list3d.js";
import { applyStageRect, renderDetail, renderDetailNavigation, renderList, renderSite, showLoadError } from "./render.js";
import { listHash, parseRoute, replaceRouteFlags, routeHash } from "./router.js";
import { applyUrlFlags, listFromParams, onMotionChange, rememberList, restoreListPosition, selectCards, setDetail3d, setOpening, state } from "./state.js";
import { artRect, stageRect } from "./stage.js";
import { displayImageUrl, isSvg } from "./svg-static.js";

const get = id => document.getElementById(id);
const ui = {
  app: get("app"), siteHeader: get("siteHeader"), list: get("listView"), detail: get("detailView"),
  notFound: get("notFound"), loadError: get("loadError"), grid: get("cardGrid"),
  chips: get("typeChips"), search: get("searchInput"), reset: get("resetFilters"),
  pagination: get("pagination"), detailBody: get("detailBody"),
  stage: get("stage"), detailArt: get("detailArt"),
  openingToggle: get("openingToggle"), detailToggle: get("detail3dToggle"),
  overlay: get("fxOverlay"), frame: get("fxFrame"), frameLine: get("fxFrameLine"),
  handoff: get("fxHandoff"), handoffArt: get("fxHandoffArt"), fallbackHost: get("fxFallbackHost"),
  debug: get("fxDebug")
};
let lightbox = null;
let detailScene = null;
let detailAbort = null;
let cssDetailDispose = null;
let fadeTimer = 0;
let webglFailed = state.debug && new URLSearchParams(location.search).get("forceCss") === "1";
let fallbackReason = webglFailed ? "debug forced CSS" : "";
let overflowBeforeFx = "";
let neighborPreload = null;
let searchTimer = 0;
let slideAnimation = null;
let incomingSlide = 0;
let chipFocus = null;
let debugMode = "none";
let debugReason = "initial";
const prefetchedPages = new Map();

function updateDebug(mode, reason) {
  debugMode = mode;
  debugReason = reason;
  if (!state.debug) return;
  let text = `FX: ${mode} (reason: ${reason})`;
  if (state.current && !ui.detail.hidden && !ui.detail.classList.contains("is-hidden") && !slideAnimation && !ui.detail.classList.contains("is-crossfade")) {
    const target = stageRect(innerWidth, innerHeight, CONFIG, state.current.width / state.current.height);
    const actual = ui.detailArt.getBoundingClientRect();
    const delta = Math.max(
      Math.abs(actual.left - target.left), Math.abs(actual.top - target.top),
      Math.abs(actual.width - target.w), Math.abs(actual.height - target.h)
    );
    const aspect = state.current.width / state.current.height;
    const maximum = state.reduced || !state.detail3dEnabled ? 0 : getDetailTilt(aspect, matchMedia("(pointer: coarse)").matches);
    text += ` · stage Δ ${delta.toFixed(2)}px · tilt ±${maximum}°`;
  }
  ui.debug.hidden = false;
  ui.debug.textContent = text;
}

function errorReason(error) {
  if (error?.code === "IMAGE_LOAD_FAILED") return "image 404 or decode";
  if (error?.code?.startsWith("SVG_")) return error.code.toLowerCase();
  if (error?.code?.startsWith("IMAGE_")) return error.code.toLowerCase();
  const message = String(error?.message || error || "unknown");
  if (/import|failed to fetch dynamically imported module|404/i.test(message)) return "import 404";
  if (/webglcontextlost/i.test(message)) return "webglcontextlost";
  if (/WebGL|context|gl\.getParameter/i.test(message)) return "WebGL unavailable";
  if (/SVG_RASTER_EMPTY/.test(message)) return "SVG raster empty";
  return message.slice(0, 80);
}

function artworkOnlyError(error) {
  return typeof error?.code === "string" && (error.code.startsWith("SVG_") || error.code.startsWith("IMAGE_"));
}

function warmOpening() {
  if (!state.openingEnabled || state.reduced || webglFailed) return;
  void import("./three/transition.js").catch(error => {
    webglFailed = true;
    fallbackReason = errorReason(error);
    updateDebug("css3d", fallbackReason);
  });
}

function syncSwitches() {
  for (const [input, enabled] of [[ui.openingToggle, state.openingEnabled], [ui.detailToggle, state.detail3dEnabled]]) {
    input.checked = !state.reduced && enabled;
    input.disabled = state.reduced;
    input.title = state.reduced ? "モーション設定により無効" : "";
    if (state.reduced) input.setAttribute("aria-describedby", "motionStatus");
    else input.removeAttribute("aria-describedby");
    input.closest(".switch").title = input.title;
  }
  get("motionStatus").hidden = !state.reduced;
}

function applyListState(params, { scrollToGrid = false } = {}) {
  const requested = listFromParams(params);
  if (requested.q !== state.list.q || requested.type !== state.list.type) prefetchedPages.clear();
  const result = selectCards(state.cards, requested);
  state.list = { ...requested, page: result.page };
  state.filteredCards = result.filtered;
  state.pageCards = result.pageCards;
  state.pageCount = result.pageCount;
  state.pageSize = result.pageSize;
  renderList(result, state.cards.length);
  if (ui.search.value !== state.list.q) ui.search.value = state.list.q;
  const canonical = listHash(state.list, state.openingEnabled, state.detail3dEnabled);
  if (parseRoute().name === "list" && location.hash !== canonical) history.replaceState(null, "", canonical);
  if (scrollToGrid && result.filtered.length) {
    setTimeout(() => {
      if (parseRoute().name !== "list") return;
      ui.grid.scrollIntoView({ behavior: "auto", block: "start" });
      ui.grid.querySelector(".card__surface")?.focus({ preventScroll: true });
    }, 0);
  }
  return result;
}

function orderFor(record) {
  return state.filteredCards.some(card => card.id === record.id) ? state.filteredCards : state.cards;
}

function displayRecord(record) {
  const order = orderFor(record);
  state.detailOrder = order;
  const index = order.findIndex(card => card.id === record.id);
  renderDetail(record, index, order.length);
  renderDetailNavigation(record, order);
  state.current = record;
}

function prefetchPage(page) {
  if (page < 1 || page > state.pageCount || page === state.list.page) return;
  const key = JSON.stringify([state.list.q, state.list.type, page, state.pageSize]);
  if (prefetchedPages.has(key)) return;
  const record = state.filteredCards[(page - 1) * state.pageSize];
  if (!record) return;
  if (state.reduced && isSvg(record)) {
    const pending = displayImageUrl(record, true);
    prefetchedPages.set(key, pending);
    void pending.then(url => {
      if (prefetchedPages.get(key) !== pending) return;
      const image = new Image();
      image.decoding = "async";
      image.src = url;
      prefetchedPages.set(key, image);
    }).catch(error => {
      if (prefetchedPages.get(key) === pending) prefetchedPages.delete(key);
      console.warn("[svg] 次ページを静止版で先読みできませんでした:", record.file, error);
    });
    return;
  }
  const image = new Image();
  image.decoding = "async";
  image.src = imageUrl(record);
  prefetchedPages.set(key, image);
}

function navigateList(next, { replace = false } = {}) {
  const hash = listHash(next, state.openingEnabled, state.detail3dEnabled);
  if (replace) history.replaceState(null, "", hash);
  if (replace || location.hash === hash) {
    applyListState(new URLSearchParams(hash.slice(hash.indexOf("?") + 1)));
    return;
  }
  location.hash = hash;
}

function commitSearch() {
  if (parseRoute().name !== "list") return;
  navigateList({ q: ui.search.value, type: state.list.type, page: 1 }, { replace: true });
}

function restoreChipFocus() {
  if (chipFocus === null) return;
  const type = chipFocus;
  chipFocus = null;
  const button = [...ui.chips.querySelectorAll("button[data-type]")].find(item => item.dataset.type === type);
  button?.focus({ preventScroll: true });
}

function disposeDetail() {
  detailAbort?.abort();
  detailAbort = null;
  detailScene?.dispose();
  detailScene = null;
  cssDetailDispose?.();
  cssDetailDispose = null;
  ui.stage.classList.remove("is-webgl", "is-css3d");
  ui.stage.querySelector("canvas.shared-canvas")?.remove();
}

function showList() {
  ui.siteHeader.hidden = false;
  ui.list.hidden = false;
  ui.detail.hidden = true;
  ui.detail.classList.remove("is-hidden", "is-entering", "is-ready", "is-crossfade");
  ui.notFound.hidden = true;
  ui.loadError.hidden = true;
  document.body.classList.remove("is-detail");
  state.current = null;
}

function showDetail() {
  ui.siteHeader.hidden = true;
  ui.list.hidden = true;
  ui.detail.hidden = false;
  ui.detail.classList.remove("is-hidden", "is-crossfade", "is-entering");
  ui.detail.classList.add("is-ready");
  ui.notFound.hidden = true;
  ui.loadError.hidden = true;
  document.body.classList.add("is-detail");
  window.scrollTo({ top: 0, behavior: "auto" });
}

function showNotFound() {
  ui.siteHeader.hidden = false;
  ui.list.hidden = true;
  ui.detail.hidden = true;
  ui.notFound.hidden = false;
  ui.loadError.hidden = true;
  document.body.classList.remove("is-detail");
  state.current = null;
}

function preloadNeighbor(record) {
  if (!CONFIG.detail.preloadNeighbors) return;
  const order = state.detailOrder.length ? state.detailOrder : state.cards;
  const index = order.findIndex(card => card.id === record.id);
  const neighbor = order[index + 1] || order[index - 1];
  if (!neighbor) return;
  if (state.reduced && isSvg(neighbor)) {
    void displayImageUrl(neighbor, true).then(url => {
      if (state.current?.id !== record.id) return;
      const image = new Image();
      image.decoding = "async";
      image.src = url;
      neighborPreload = image;
    }).catch(error => console.warn("[svg] 隣接画像を静止版で先読みできませんでした:", neighbor.file, error));
    return;
  }
  const image = new Image();
  image.decoding = "async";
  image.src = imageUrl(neighbor);
  neighborPreload = image;
}

function detailIsCurrent(record, token, signal) {
  return !signal.aborted && state.routeToken === token && state.current?.id === record.id && !ui.detail.hidden;
}

async function initDetailScene(record, token) {
  disposeDetail();
  if (state.reduced || !state.detail3dEnabled) {
    updateDebug("none", state.reduced ? "reduced motion" : "detail 3D off");
    return;
  }
  if (/\.svg$/i.test(record.file) && record.render === "css") {
    cssDetailDispose = activateCssDetail(ui.stage, record);
    updateDebug("css3d", webglFailed ? `${fallbackReason}; SVG keeps its image animation` : "SVG keeps its image animation");
    return;
  }
  if (webglFailed) {
    cssDetailDispose = activateCssDetail(ui.stage, record);
    updateDebug("css3d", fallbackReason);
    return;
  }
  const abort = new AbortController();
  detailAbort = abort;
  try {
    const { createDetailScene } = await import("./three/detail.js");
    if (!detailIsCurrent(record, token, abort.signal)) return;
    const { box, art } = applyStageRect(record);
    const scene = await createDetailScene({ record, stage: ui.stage, image: ui.detailArt, box, art, signal: abort.signal });
    if (!detailIsCurrent(record, token, abort.signal)) { scene.dispose(); return; }
    detailScene = scene;
    scene.start();
    ui.stage.classList.add("is-webgl");
    updateDebug("webgl", "three windows / physical reflection");
  } catch (error) {
    if (abort.signal.aborted) return;
    console.warn("[detail] CSS へ切り替えます:", error);
    if (!artworkOnlyError(error)) webglFailed = true;
    fallbackReason = errorReason(error);
    ui.stage.querySelector("canvas.shared-canvas")?.remove();
    if (error?.code === "IMAGE_LOAD_FAILED" && ui.detailArt.hidden) {
      updateDebug("none", fallbackReason);
    } else {
      cssDetailDispose = activateCssDetail(ui.stage, record);
      updateDebug("css3d", fallbackReason);
    }
  }
}

function renderDirectDetail(record, token, initial) {
  displayRecord(record);
  preloadNeighbor(record);
  const fromList = !initial && !ui.list.hidden;
  if (fromList) {
    clearTimeout(fadeTimer);
    ui.detail.hidden = false;
    ui.detail.classList.remove("is-hidden", "is-ready");
    ui.detail.classList.add("is-crossfade");
    ui.notFound.hidden = true;
    requestAnimationFrame(() => {
      if (token === state.routeToken) ui.detail.classList.add("is-ready");
    });
    fadeTimer = setTimeout(() => {
      if (token !== state.routeToken) return;
      showDetail();
      get("backButton").focus({ preventScroll: true });
      void initDetailScene(record, token);
    }, 160);
  } else {
    showDetail();
    void initDetailScene(record, token);
  }
}

function prepareOverlay(pending) {
  overflowBeforeFx = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  ui.app.inert = true;
  ui.overlay.hidden = false;
  ui.overlay.classList.remove("is-fading");
  ui.frame.hidden = true;
  ui.handoff.hidden = false;
  ui.handoff.style.setProperty("--handoff-left", `${pending.source.left}px`);
  ui.handoff.style.setProperty("--handoff-top", `${pending.source.top}px`);
  ui.handoff.style.setProperty("--handoff-w", `${pending.source.w}px`);
  ui.handoff.style.setProperty("--handoff-h", `${pending.source.h}px`);
  ui.handoffArt.src = pending.image?.currentSrc || pending.image?.src || imageUrl(pending.record);
  ui.handoffArt.alt = "";
  ui.fallbackHost.replaceChildren();
  pending.origin.style.visibility = "hidden";
}

function cleanupOverlay(pending) {
  ui.overlay.hidden = true;
  ui.overlay.classList.remove("is-fading");
  ui.frame.hidden = true;
  ui.handoff.hidden = true;
  ui.fallbackHost.replaceChildren();
  ui.overlay.querySelector("canvas.shared-canvas")?.remove();
  ui.app.inert = false;
  document.body.style.overflow = overflowBeforeFx;
  pending.origin.style.visibility = "";
  state.fxLock = false;
  if (state.pending === pending) state.pending = null;
  if (!ui.detail.hidden && !ui.detail.classList.contains("is-hidden")) get("backButton").focus({ preventScroll: true });
  else if (parseRoute().name === "list") pending.focusTarget.focus({ preventScroll: true });
}

function cancelPending() {
  const pending = state.pending;
  if (!pending) return;
  pending.abort.abort();
  pending.controller?.cancel();
  cleanupOverlay(pending);
}

function pendingIsCurrent(pending, token) {
  const route = parseRoute();
  return state.pending === pending && state.routeToken === token && !pending.abort.signal.aborted
    && route.name === "card" && route.id === pending.record.id;
}

function handoffDetail(pending, token) {
  if (!pendingIsCurrent(pending, token) || pending.handed) return;
  pending.handed = true;
  applyStageRect(pending.record);
  showDetail();
  preloadNeighbor(pending.record);
  void initDetailScene(pending.record, token);
}

async function startOpening(pending, token) {
  const options = {
    record: pending.record, image: pending.image, source: pending.source, goal: pending.goal,
    overlay: ui.overlay, frameSvg: ui.frame, frameLine: ui.frameLine,
    handoff: ui.handoff, handoffArt: ui.handoffArt,
    host: ui.fallbackHost, signal: pending.abort.signal,
    onHandoff: () => handoffDetail(pending, token)
  };
  try {
    let controller;
    if (!webglFailed) {
      try {
        const { createOpening } = await import("./three/transition.js");
        if (!pendingIsCurrent(pending, token)) return;
        ui.frame.hidden = false;
        controller = await createOpening(options);
        if (!pendingIsCurrent(pending, token)) { controller.cancel(); return; }
        updateDebug("webgl", "opening / edge particles");
      } catch (error) {
        if (!pendingIsCurrent(pending, token)) return;
        if (!artworkOnlyError(error)) webglFailed = true;
        fallbackReason = errorReason(error);
        console.warn("[opening] CSS へ切り替えます:", error);
        ui.overlay.querySelector("canvas.shared-canvas")?.remove();
      }
    }
    if (!controller) {
      if (!pendingIsCurrent(pending, token)) return;
      ui.frame.hidden = false;
      controller = playCssOpening(options);
      updateDebug("css3d", fallbackReason || "WebGL unavailable");
    }
    pending.controller = controller;
    if (pending.skip) controller.finish();
    const result = await controller.done;
    if (result.status !== "cancel" && !pending.handed && pendingIsCurrent(pending, token)) handoffDetail(pending, token);
  } catch (error) {
    if (state.pending === pending && !pending.abort.signal.aborted) {
      console.error("[opening] 演出を終了して詳細を表示します:", error);
      updateDebug("none", errorReason(error));
    }
  } finally {
    if (state.pending === pending) {
      if (!pending.handed && pendingIsCurrent(pending, token)) handoffDetail(pending, token);
      cleanupOverlay(pending);
    }
  }
}

function finishOpeningNow() {
  const pending = state.pending;
  if (!pending) return;
  if (pending.controller) { pending.controller.finish(); return; }
  pending.skip = true;
  pending.abort.abort();
  handoffDetailBeforeAbort(pending);
}

function handoffDetailBeforeAbort(pending) {
  const token = state.routeToken;
  if (state.pending !== pending || parseRoute().id !== pending.record.id) return;
  pending.handed = true;
  if (state.current?.id !== pending.record.id) {
    displayRecord(pending.record);
  }
  applyStageRect(pending.record);
  showDetail();
  preloadNeighbor(pending.record);
  void initDetailScene(pending.record, token);
  cleanupOverlay(pending);
}

function onRouteChange(initial = false) {
  const route = parseRoute();
  const token = ++state.routeToken;
  const slide = incomingSlide;
  incomingSlide = 0;
  slideAnimation?.cancel();
  slideAnimation = null;
  applyUrlFlags(route.params);
  syncSwitches();
  if (route.name !== "list") chipFocus = null;
  if (state.pending && state.fxLock && route.name === "card" && route.id === state.pending.record.id && !state.pending.started) {
    const pending = state.pending;
    pending.started = true;
    displayRecord(pending.record);
    ui.detail.hidden = false;
    ui.detail.classList.add("is-hidden");
    void startOpening(pending, token);
    return;
  }
  const hadDetail = Boolean(state.current);
  cancelPending();
  clearTimeout(fadeTimer);
  disposeDetail();
  if (route.name === "list") {
    clearTimeout(searchTimer);
    const incoming = listFromParams(route.params);
    const pageOnly = incoming.page !== state.list.page && incoming.q === state.list.q && incoming.type === state.list.type;
    showList();
    applyListState(route.params, { scrollToGrid: pageOnly && !hadDetail && !initial });
    restoreChipFocus();
    if (hadDetail && !initial) restoreListPosition();
    updateDebug("none", state.reduced ? "reduced motion" : "list view");
    return;
  }
  if (route.name === "card") {
    const record = state.byId.get(route.id);
    if (record) {
      if (record.id !== route.id) {
        location.replace(routeHash({ name: "card", id: record.id, params: route.params }, state.openingEnabled, state.detail3dEnabled));
        return;
      }
      renderDirectDetail(record, token, initial);
      if (slide && hadDetail && !initial) {
        if (state.reduced) get("detailHeading").focus({ preventScroll: true });
        else slideDetailIn(slide, token);
      }
      return;
    }
  }
  showNotFound();
  updateDebug("none", "card not found");
}

function slideOptions() {
  const tokens = getComputedStyle(document.documentElement);
  return {
    duration: parseFloat(tokens.getPropertyValue("--dur-ui")) / 2,
    easing: tokens.getPropertyValue("--ease").trim(),
    fill: "forwards"
  };
}

function navigateDetail(direction) {
  if (!state.current || state.fxLock || lightbox?.isOpen || slideAnimation) return;
  const index = state.detailOrder.findIndex(card => card.id === state.current.id);
  const next = state.detailOrder[index + direction];
  if (!next) return;
  const hash = routeHash({ name: "card", id: next.id }, state.openingEnabled, state.detail3dEnabled);
  if (state.reduced) { location.hash = hash; return; }
  const animation = ui.detailBody.animate([
    { opacity: 1, transform: "translateX(0)" },
    { opacity: 0, transform: `translateX(${-direction * 18}px)` }
  ], slideOptions());
  slideAnimation = animation;
  animation.finished.then(() => {
    if (slideAnimation !== animation) return;
    incomingSlide = direction;
    location.hash = hash;
  }).catch(() => { if (slideAnimation === animation) slideAnimation = null; });
}

function slideDetailIn(direction, token) {
  const animation = ui.detailBody.animate([
    { opacity: 0, transform: `translateX(${direction * 18}px)` },
    { opacity: 1, transform: "translateX(0)" }
  ], slideOptions());
  slideAnimation = animation;
  animation.finished.then(() => {
    if (slideAnimation !== animation) return;
    slideAnimation = null;
    if (token === state.routeToken) {
      updateDebug(debugMode, debugReason);
      get("detailHeading").focus({ preventScroll: true });
    }
  }).catch(() => { if (slideAnimation === animation) slideAnimation = null; });
}

function goBackToList() {
  const previous = parseRoute(state.previous.hash);
  const route = { name: "list", params: previous.name === "list" ? previous.params : new URLSearchParams() };
  location.hash = routeHash(route, state.openingEnabled, state.detail3dEnabled);
}

async function copyDetailLink() {
  if (!state.current) return;
  const url = new URL(routeHash({ name: "card", id: state.current.id }, state.openingEnabled, state.detail3dEnabled), document.baseURI).href;
  const status = get("copyStatus");
  try {
    if (navigator.share) await navigator.share({ title: state.current.title, url });
    else {
      await navigator.clipboard.writeText(url);
      status.textContent = "コピーしました";
    }
  } catch (error) {
    if (error.name !== "AbortError") status.textContent = "共有できませんでした。URLをアドレス欄からコピーしてください。";
  }
}

function wireEvents() {
  ui.grid.addEventListener("click", event => {
    const link = event.target.closest(".card__surface");
    if (!link) return;
    const cardElement = link.closest(".card");
    if (state.fxLock || cardElement.dataset.dragged === "true") { event.preventDefault(); return; }
    const record = state.byId.get(cardElement.dataset.id);
    if (!record) return;
    event.preventDefault();
    rememberList(location.hash || "#/", window.scrollY);
    const useOpening = state.openingEnabled && !state.reduced;
    if (useOpening) {
      const picture = link.querySelector(".card__picture").getBoundingClientRect();
      const aspect = record.width / record.height;
      const source = artRect({ left: picture.left + 1, top: picture.top + 1, w: picture.width - 2, h: picture.height - 2 }, aspect);
      const goal = stageRect(innerWidth, innerHeight, CONFIG, aspect);
      const pending = {
        record, source, goal, image: link.querySelector("img"), origin: cardElement, focusTarget: link,
        abort: new AbortController(), controller: null, skip: false, handed: false, started: false
      };
      state.pending = pending;
      state.fxLock = true;
      prepareOverlay(pending);
    }
    location.hash = routeHash({ name: "card", id: record.id }, state.openingEnabled, state.detail3dEnabled);
  });
  ui.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(commitSearch, 150);
  });
  ui.search.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    clearTimeout(searchTimer);
    commitSearch();
  });
  ui.chips.addEventListener("click", event => {
    const chip = event.target.closest("button[data-type]");
    if (!chip || !ui.chips.contains(chip)) return;
    clearTimeout(searchTimer);
    chipFocus = chip.dataset.type;
    const before = location.hash;
    navigateList({ q: ui.search.value, type: chip.dataset.type, page: 1 });
    if (location.hash === before) restoreChipFocus();
  });
  ui.reset.addEventListener("click", () => {
    clearTimeout(searchTimer);
    ui.search.value = "";
    navigateList({ q: "", type: "", page: 1 });
  });
  ui.pagination.addEventListener("click", event => {
    const button = event.target.closest("button[data-page]");
    if (!button || button.disabled || !ui.pagination.contains(button)) return;
    if (ui.search.value !== state.list.q) { clearTimeout(searchTimer); commitSearch(); return; }
    const page = Number(button.dataset.page);
    if (!Number.isInteger(page) || page < 1 || page > state.pageCount || page === state.list.page) return;
    clearTimeout(searchTimer);
    navigateList({ ...state.list, page });
  });
  const warmTargetPage = event => {
    const button = event.target.closest("button[data-page]");
    if (button && !button.disabled && ui.pagination.contains(button)) prefetchPage(Number(button.dataset.page));
  };
  ui.pagination.addEventListener("pointerover", warmTargetPage);
  ui.pagination.addEventListener("pointerdown", warmTargetPage);
  ui.pagination.addEventListener("focusin", warmTargetPage);
  const coarsePointer = matchMedia("(pointer: coarse)");
  const onPointerMode = () => {
    if (parseRoute().name === "list") applyListState(parseRoute().params);
    else state.pageSize = coarsePointer.matches ? CONFIG.list.pageSizeCoarse : CONFIG.list.pageSize;
  };
  if (typeof coarsePointer.addEventListener === "function") coarsePointer.addEventListener("change", onPointerMode);
  else coarsePointer.addListener(onPointerMode);
  ui.openingToggle.addEventListener("change", () => {
    setOpening(ui.openingToggle.checked);
    if (state.openingEnabled) warmOpening();
    replaceRouteFlags(parseRoute(), state.openingEnabled, state.detail3dEnabled);
    updateDebug("none", state.openingEnabled ? "opening on / list view" : "opening off");
  });
  ui.detailToggle.addEventListener("change", () => {
    setDetail3d(ui.detailToggle.checked);
    replaceRouteFlags(parseRoute(), state.openingEnabled, state.detail3dEnabled);
    if (state.current && !ui.detail.hidden) void initDetailScene(state.current, state.routeToken);
  });
  get("backButton").addEventListener("click", goBackToList);
  get("detailPrev").addEventListener("click", () => navigateDetail(-1));
  get("detailNext").addEventListener("click", () => navigateDetail(1));
  for (const anchor of document.querySelectorAll('a[href="#/"]')) anchor.addEventListener("click", event => {
    event.preventDefault();
    location.hash = routeHash({ name: "list" }, state.openingEnabled, state.detail3dEnabled);
  });
  get("stageOpen").addEventListener("click", event => {
    if (ui.stage.dataset.dragged === "true") { event.preventDefault(); return; }
    if (state.current && !state.fxLock && !slideAnimation) lightbox.open(state.current);
  });
  get("originalButton").addEventListener("click", () => { if (state.current && !state.fxLock && !slideAnimation) lightbox.open(state.current); });
  get("copyButton").addEventListener("click", copyDetailLink);
  get("exploreButton").addEventListener("click", () => get("gallery").scrollIntoView({ behavior: state.reduced ? "auto" : "smooth" }));
  window.addEventListener("hashchange", () => onRouteChange());
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && state.fxLock) { event.preventDefault(); finishOpeningNow(); }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.fxLock) finishOpeningNow();
  });
  window.addEventListener("resize", () => {
    if (state.fxLock && !state.pending?.controller) { finishOpeningNow(); return; }
    if (!state.current || ui.detail.hidden) return;
    const { box, art } = applyStageRect(state.current);
    detailScene?.resize(box, art);
  });
  window.addEventListener("douni:webgl-lost", () => {
    webglFailed = true;
    fallbackReason = "webglcontextlost";
    if (state.fxLock) { finishOpeningNow(); return; }
    if (state.current) void initDetailScene(state.current, state.routeToken);
  });
  onMotionChange(() => {
    syncSwitches();
    prefetchedPages.clear();
    neighborPreload = null;
    if (state.reduced && slideAnimation) slideAnimation.finish();
    if (state.fxLock && state.reduced) { finishOpeningNow(); return; }
    if (state.current && !ui.detail.hidden) {
      const record = state.current;
      if (isSvg(record)) displayRecord(record);
      void initDetailScene(record, state.routeToken);
      lightbox?.refreshMotion();
      return;
    }
    if (parseRoute().name === "list") {
      const y = window.scrollY;
      applyListState(parseRoute().params);
      setTimeout(() => window.scrollTo({ top: y, behavior: "auto" }), 0);
    }
    updateDebug("none", state.reduced ? "reduced motion" : "list view");
  });
}

async function start() {
  renderSite();
  syncSwitches();
  get("skipToMain").addEventListener("click", () => {
    const main = get("main");
    main.focus({ preventScroll: true });
    main.scrollIntoView({ behavior: "auto", block: "start" });
  });
  try {
    const collection = await loadCards();
    state.cards = collection.cards;
    state.byId = collection.byId;
    const openingRoute = parseRoute();
    const prior = openingRoute.name === "list" ? openingRoute : parseRoute(state.previous.hash);
    const initialList = listFromParams(prior.params);
    const initialSelection = selectCards(state.cards, initialList);
    state.list = { ...initialList, page: initialSelection.page };
    state.filteredCards = initialSelection.filtered;
    state.pageCards = initialSelection.pageCards;
    state.pageCount = initialSelection.pageCount;
    state.pageSize = initialSelection.pageSize;
    bindListTilt(ui.grid);
    lightbox = createLightbox(record => orderFor(record));
    wireEvents();
    if (!location.hash) history.replaceState(null, "", listHash(state.list, state.openingEnabled, state.detail3dEnabled));
    onRouteChange(true);
    if (parseRoute().name === "list" && state.openingEnabled && !state.reduced) {
      if ("requestIdleCallback" in window) requestIdleCallback(warmOpening, { timeout: 1500 });
      else setTimeout(warmOpening, 400);
    }
  } catch (error) {
    console.error("[cards] カード帖を開けませんでした:", error);
    showLoadError(error);
    updateDebug("none", errorReason(error));
  }
}

void start();

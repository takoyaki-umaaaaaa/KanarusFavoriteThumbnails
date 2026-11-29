// 検索・種別・ページ・FX・直前の一覧位置を保持し、一覧の純粋な絞り込み計算を行います。変更はURL復元と表示順に影響します。
import { CONFIG } from "./config.js";

const OPEN_KEY = "douni:fx:opening";
const DETAIL_KEY = "douni:fx:detail3d";
const LIST_KEY = "douni:list:previous";

function readLocal(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    return stored === "0" ? false : stored === "1" ? true : fallback;
  } catch {
    return fallback;
  }
}

export function listFromParams(params) {
  const parsed = Number(params.get("page"));
  return {
    q: params.get("q") || "",
    type: params.has("type") ? params.get("type") || "" : CONFIG.list.defaultType,
    page: Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1
  };
}

function readPrevious() {
  const fallback = { hash: "#/", q: "", type: "", page: 1, scrollY: 0 };
  try {
    const value = JSON.parse(sessionStorage.getItem(LIST_KEY) || "null");
    if (!value || typeof value.hash !== "string" || !Number.isFinite(value.scrollY)) return fallback;
    const query = value.hash.includes("?") ? value.hash.slice(value.hash.indexOf("?") + 1) : "";
    const params = listFromParams(new URLSearchParams(query));
    return {
      hash: value.hash,
      q: typeof value.q === "string" ? value.q : params.q,
      type: typeof value.type === "string" ? value.type : params.type,
      page: Number.isSafeInteger(value.page) && value.page > 0 ? value.page : params.page,
      scrollY: Math.max(0, value.scrollY)
    };
  } catch {
    console.warn("[state] 一覧の復元情報を読み込めませんでした。");
    return fallback;
  }
}

const motion = matchMedia("(prefers-reduced-motion: reduce)");

export const state = {
  cards: [], byId: new Map(), current: null,
  list: { q: "", type: "", page: 1 },
  filteredCards: [], pageCards: [], pageCount: 1, pageSize: CONFIG.list.pageSize,
  detailOrder: [],
  fxLock: false, pending: null, routeToken: 0,
  openingEnabled: readLocal(OPEN_KEY, CONFIG.effects.opening),
  detail3dEnabled: readLocal(DETAIL_KEY, CONFIG.effects.detail3d),
  reduced: motion.matches,
  previous: readPrevious(),
  debug: new URLSearchParams(location.search).get("debug") === "1"
};

export function normalizeSearch(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase("ja").trim();
}

function searchableText(card) {
  return [card.title, card.summary, card.description, card.type, ...card.tags].join(" ").normalize("NFKC").toLocaleLowerCase("ja");
}

function sortedCards(cards, sort) {
  if (sort === "manual") return [...cards];
  const withIndex = cards.map((card, index) => ({ card, index }));
  withIndex.sort((a, b) => {
    if (sort === "title") return a.card.title.localeCompare(b.card.title, "ja") || a.index - b.index;
    const timestamp = card => /^\d{4}-\d{2}-\d{2}$/.test(card.date) ? Date.parse(`${card.date}T00:00:00Z`) : NaN;
    const aDate = timestamp(a.card);
    const bDate = timestamp(b.card);
    return (Number.isFinite(bDate) ? bDate : -Infinity) - (Number.isFinite(aDate) ? aDate : -Infinity) || a.index - b.index;
  });
  return withIndex.map(entry => entry.card);
}

export function selectCards(cards, list, cfg = CONFIG, coarse = matchMedia("(pointer: coarse)").matches) {
  // hidden は一覧から除外する種別。カードの type 自体は自由入力のまま。
  const available = cards.filter(card => (!cfg.detail.hideDraft || !card.draft) && !cfg.types.hidden.includes(card.type));
  const query = normalizeSearch(list.q);
  const searched = query ? available.filter(card => searchableText(card).includes(query)) : available;
  const counts = new Map();
  for (const card of searched) counts.set(card.type, (counts.get(card.type) || 0) + 1);
  const types = [...new Set(available.map(card => card.type))];
  const suggested = new Map(cfg.types.suggested.map((type, index) => [type, index]));
  types.sort((a, b) => {
    if (cfg.types.order === "count") return (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b, "ja");
    if (cfg.types.order === "name") return a.localeCompare(b, "ja");
    return (suggested.get(a) ?? Infinity) - (suggested.get(b) ?? Infinity) || a.localeCompare(b, "ja");
  });
  const matchingType = list.type ? searched.filter(card => card.type === list.type) : searched;
  const filtered = sortedCards(matchingType, cfg.list.sort);
  const pageSize = coarse ? cfg.list.pageSizeCoarse : cfg.list.pageSize;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, Number(list.page) || 1), pageCount);
  return {
    available, searched, filtered,
    pageCards: filtered.slice((page - 1) * pageSize, page * pageSize),
    page, pageCount, pageSize, counts, types, selectedType: list.type
  };
}

export function onMotionChange(callback) {
  const handler = event => {
    state.reduced = event.matches;
    callback(event.matches);
  };
  if (typeof motion.addEventListener === "function") motion.addEventListener("change", handler);
  else motion.addListener(handler);
  return () => {
    if (typeof motion.removeEventListener === "function") motion.removeEventListener("change", handler);
    else motion.removeListener(handler);
  };
}

export function setOpening(value) {
  state.openingEnabled = Boolean(value);
  try { localStorage.setItem(OPEN_KEY, state.openingEnabled ? "1" : "0"); }
  catch { console.warn("[state] 開封演出の設定は保存できませんでした。"); }
}

export function setDetail3d(value) {
  state.detail3dEnabled = Boolean(value);
  try { localStorage.setItem(DETAIL_KEY, state.detail3dEnabled ? "1" : "0"); }
  catch { console.warn("[state] 鑑賞モードの設定は保存できませんでした。"); }
}

export function applyUrlFlags(params) {
  if (params.has("fx")) setOpening(params.get("fx") !== "0");
  if (params.has("d3")) setDetail3d(params.get("d3") !== "0");
}

export function rememberList(hash = location.hash || "#/", scrollY = window.scrollY) {
  state.previous = { hash, ...state.list, scrollY };
  try { sessionStorage.setItem(LIST_KEY, JSON.stringify(state.previous)); }
  catch { console.warn("[state] 一覧の位置は保存できませんでした。"); }
}

export function restoreListPosition() {
  const target = state.previous.scrollY;
  const hash = location.hash;
  let userMoved = false;
  const markInteraction = () => { userMoved = true; };
  for (const name of ["wheel", "touchstart", "keydown"]) window.addEventListener(name, markInteraction, { passive: true });
  const restore = () => {
    if (!userMoved && location.hash === hash) window.scrollTo({ top: target, behavior: "auto" });
  };
  setTimeout(restore, 0);
  setTimeout(() => {
    restore();
    for (const name of ["wheel", "touchstart", "keydown"]) window.removeEventListener(name, markInteraction);
  }, 220);
}

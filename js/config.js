// サイトの文言・枚数・効果・座標・種別候補の唯一の編集箇所。変更は各画面と演出に反映されます。
// 起動時に validateConfig() が不正値を仕様の既定値に戻し、理由を console に残します。
export const CONFIG = {
  site: {
    title: "堂荷かなる・思い出のカード帖",
    subtitle: "いろんな出来事がありました――",
    description: "せっかく作ったんだしもっと見せつけたい。そういう趣旨のものです。",
    footerNote: "",
    year: 2026,
    links: { youtube: "https://www.youtube.com/@DouniKanaruVT",
             x: "https://x.com/DouniKanaruVT" }
  },
  list: {
    pageSize: 15,             // 1ページのカード枚数（6〜60）
    pageSizeCoarse: 8,        // pointer:coarse のとき
    cardAspect: "16/9",       // "16/9" | "4/3" | "1/1"
    minCardWidth: 260,
    showSummary: true,
    showTypeBadge: true,
    sort: "manual",           // "manual" | "newest" | "title"
    defaultType: ""
  },
  detail: {
    showDraftBadge: true,
    hideDraft: false,
    showCredit: true,
    preloadNeighbors: 1
  },
  effects: {
    opening: true,
    openingDurationMs: 800,   // 450〜1100
    detail3d: true,
    tiltList: 8,              // 一覧カードの最大傾き（度）
    tiltListCoarse: 4.8,
    tiltDetail: 25,           // 16:9 の詳細画像（従来値を維持）
    tiltDetailMobile: 14,
    tiltDetailSquare: 30,     // 近正方形は反射を見せるため30度
    tiltDetailSquareMobile: 21,
    squareAspectLimit: 1.18,  // max(width/height,height/width) がこの値以下
    detailOverscanMin: 64,    // 額より前へ出る板の描画余白（CSS px）
    detailOverscanExtra: 0.12, // 回転の遠近・平行移動・枠の余白
    detailPressDepth: 0.04,  // 指先の押し込み（板幅=1、静止時は元の位置）
    detailSafeGap: 6,        // 固定ヘッダーの下に確保する余白（px）
    particles: { desktop: 180, mobile: 90 },
    stars:     { desktop: 150, mobile: 80 },
    stageForSvg: "css",       // "css" | "3d"
    adaptiveQuality: true     // 30fps 未満で粒数を半減
  },
  stage: {                    // js/stage.js と同じ座標契約
    aspect: 1.6,
    maxWidth: 920,
    widthRatio: 0.56,
    minInfoW: 380,
    headerH: 56,
    yOffset: 0
  },
  types: {
    suggested: ["雑談サムネ","ゲーム配信サムネ","コラボ・企画宣伝","大喜利・回答画像","解説・告知","その他"],
    hidden: [],
    order: "suggested-first"  // "suggested-first" | "count" | "name"
  },
  images: {
    base: "images/",
    thumbs: false             // 将来用。今回は false 固定
  },
  data: { path: "data/cards.json" }
};

const isText = value => typeof value === "string";
const isNonempty = value => isText(value) && value.trim().length > 0;
const isBoolean = value => typeof value === "boolean";
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const number = (min, max) => value => Number.isFinite(value) && value >= min && value <= max;
const oneOf = values => value => values.includes(value);
const stringList = allowEmpty => value => Array.isArray(value) && (allowEmpty || value.length > 0)
  && value.every(item => isNonempty(item));

function httpsHost(value, hosts) {
  if (!isNonempty(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && hosts.includes(parsed.hostname);
  } catch {
    return false;
  }
}

function relativePath(value) {
  return isNonempty(value) && !value.startsWith("/") && !value.includes("?")
    && !value.includes("#") && value.split("/").every(part => part !== "." && part !== "..");
}

// 各項目の最後の値は、不正な編集があった場合の仕様上の既定値です。
const RULES = [
  ["site.title", isNonempty, "堂荷かなる・思い出のカード帖"],
  ["site.subtitle", isText, "配信の記憶を、一枚ずつ。"],
  ["site.description", isText, "過去に作った配信サムネイルや宣伝画像を、カードで鑑賞できる小さなアーカイブです。"],
  ["site.footerNote", isText, ""],
  ["site.year", integer(2000, 2100), 2026],
  ["site.links.youtube", value => httpsHost(value, ["www.youtube.com", "youtube.com", "youtu.be"]), "https://www.youtube.com/@DouniKanaruVT"],
  ["site.links.x", value => httpsHost(value, ["x.com", "twitter.com"]), "https://x.com/DouniKanaruVT"],
  ["list.pageSize", integer(6, 60), 15],
  ["list.pageSizeCoarse", integer(6, 60), 8],
  ["list.cardAspect", oneOf(["16/9", "4/3", "1/1"]), "16/9"],
  ["list.minCardWidth", integer(180, 600), 260],
  ["list.showSummary", isBoolean, true],
  ["list.showTypeBadge", isBoolean, true],
  ["list.sort", oneOf(["manual", "newest", "title"]), "manual"],
  ["list.defaultType", isText, ""],
  ["detail.showDraftBadge", isBoolean, true],
  ["detail.hideDraft", isBoolean, false],
  ["detail.showCredit", isBoolean, true],
  ["detail.preloadNeighbors", integer(0, 3), 1],
  ["effects.opening", isBoolean, true],
  ["effects.openingDurationMs", integer(450, 1100), 800],
  ["effects.detail3d", isBoolean, true],
  ["effects.tiltList", number(0, 30), 8],
  ["effects.tiltListCoarse", number(0, 30), 4.8],
  ["effects.tiltDetail", number(0, 45), 20],
  ["effects.tiltDetailMobile", number(0, 45), 14],
  ["effects.tiltDetailSquare", number(0, 45), 30],
  ["effects.tiltDetailSquareMobile", number(0, 45), 21],
  ["effects.squareAspectLimit", number(1, 1.5), 1.18],
  ["effects.detailOverscanMin", number(0, 400), 64],
  ["effects.detailOverscanExtra", number(0, .6), .12],
  ["effects.detailPressDepth", number(0, .2), .04],
  ["effects.detailSafeGap", number(0, 40), 6],
  ["effects.particles.desktop", integer(0, 500), 180],
  ["effects.particles.mobile", integer(0, 500), 90],
  ["effects.stars.desktop", integer(0, 500), 150],
  ["effects.stars.mobile", integer(0, 500), 80],
  ["effects.stageForSvg", oneOf(["css", "3d"]), "css"],
  ["effects.adaptiveQuality", isBoolean, true],
  ["stage.aspect", number(0.5, 4), 1.6],
  ["stage.maxWidth", number(320, 2000), 920],
  ["stage.widthRatio", number(0.2, 0.9), 0.56],
  ["stage.minInfoW", number(320, 1000), 380],
  ["stage.headerH", number(44, 120), 56],
  ["stage.yOffset", number(-200, 200), 0],
  ["types.suggested", stringList(false), ["雑談サムネ","ゲーム配信サムネ","コラボ・企画宣伝","大喜利・回答画像","解説・告知","その他"]],
  ["types.hidden", stringList(true), []],
  ["types.order", oneOf(["suggested-first", "count", "name"]), "suggested-first"],
  ["images.base", relativePath, "images/"],
  ["images.thumbs", value => value === false, false],
  ["data.path", relativePath, "data/cards.json"]
];

function readPath(root, path) {
  return path.split(".").reduce((node, key) => node?.[key], root);
}

function writePath(root, path, value) {
  const keys = path.split(".");
  let node = root;
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== "object" || Array.isArray(node[key])) node[key] = {};
    node = node[key];
  }
  node[keys[keys.length - 1]] = Array.isArray(value) ? [...value] : value;
}

export function validateConfig(config = CONFIG) {
  for (const [path, isValid, fallback] of RULES) {
    const value = readPath(config, path);
    if (isValid(value)) continue;
    console.warn(`[config] ${path} が不正なため既定値へ戻しました。`, value);
    writePath(config, path, fallback);
  }
  return config;
}

validateConfig();

// 近正方形だけ傾きを深くする。比率は向きを問わず判定し、従来の20°/14°は変えない。
export function getDetailTilt(aspect, coarse = false, cfg = CONFIG) {
  const nearSquare = Number.isFinite(aspect) && aspect > 0
    && Math.max(aspect, 1 / aspect) <= cfg.effects.squareAspectLimit;
  if (coarse) return nearSquare
    ? Math.max(cfg.effects.tiltDetailMobile, cfg.effects.tiltDetailSquareMobile)
    : cfg.effects.tiltDetailMobile;
  return nearSquare
    ? Math.max(cfg.effects.tiltDetail, cfg.effects.tiltDetailSquare)
    : cfg.effects.tiltDetail;
}

// カメラは+Z、画面の下は+ny。押した辺のZが負（奥）になるよう X/Y の符号を揃える。
export function getPressTilt(nx, ny, aspect, coarse = false, cfg = CONFIG) {
  const x = Math.max(-1, Math.min(1, Number(nx) || 0));
  const y = Math.max(-1, Math.min(1, Number(ny) || 0));
  const degrees = getDetailTilt(aspect, coarse, cfg);
  return { rx: y * degrees, ry: x * degrees };
}

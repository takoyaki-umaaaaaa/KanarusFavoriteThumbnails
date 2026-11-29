// cards.json 由来の文言を textContent で一覧と詳細へ描画します。変更は額装・記録欄・画像の配置に影響します。
import { CONFIG } from "./config.js";
import { imageUrl } from "./data.js";
import { displayImageUrl, isSvg } from "./svg-static.js";
import { artRect, stageBox } from "./stage.js";

const NS = "http://www.w3.org/2000/svg";
const imageRecords = new WeakMap();
let imageObserver;
let detailRequest = 0;

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function decoration(name, className) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `assets/decor.svg#${name}`);
  svg.append(use);
  return svg;
}

function onImageError(image) {
  const picture = image.closest(".card__picture");
  if (picture && !picture.classList.contains("is-error")) {
    picture.classList.add("is-error");
    picture.setAttribute("aria-busy", "false");
    const missing = node("span", "card__missing", "画像を読み込めませんでした");
    missing.setAttribute("role", "status");
    picture.append(missing);
  }
  console.warn("[cards] 画像を読み込めませんでした:", image.currentSrc || image.dataset.src);
}

export function renderSite() {
  document.title = CONFIG.site.title;
  document.querySelector('meta[name="description"]').content = CONFIG.site.description;
  document.querySelector("#siteTitle").textContent = CONFIG.site.title;
  document.querySelector("#siteSubtitle").textContent = CONFIG.site.subtitle;
  document.querySelector("#siteDescription").textContent = CONFIG.site.description;
  document.querySelector("#footerTitle").textContent = CONFIG.site.title;
  document.querySelector("#footerNote").textContent = CONFIG.site.footerNote || CONFIG.site.subtitle;
  document.querySelector("#footerYear").textContent = `© ${CONFIG.site.year}`;
  for (const id of ["headerYoutube", "footerYoutube"]) document.getElementById(id).href = CONFIG.site.links.youtube;
  for (const id of ["headerX", "footerX"]) document.getElementById(id).href = CONFIG.site.links.x;
  document.documentElement.style.setProperty("--card-min-w", `${CONFIG.list.minCardWidth}px`);
  document.documentElement.style.setProperty("--card-aspect", CONFIG.list.cardAspect.replace("/", " / "));
}

function createCard(record, index, total, priority) {
  const article = node("article", "card");
  article.dataset.id = record.id;
  article.append(node("span", "card__shadow"));
  const link = node("a", "card__surface");
  link.href = `#/card/${encodeURIComponent(record.id)}`;
  link.setAttribute("aria-label", `${record.title} の詳細を見る`);
  const picture = node("div", "card__picture");
  picture.setAttribute("aria-busy", "true");
  const image = node("img");
  image.alt = record.alt;
  image.width = record.width;
  image.height = record.height;
  image.loading = "lazy";
  image.decoding = "async";
  if (priority) image.setAttribute("fetchpriority", "high");
  image.dataset.src = imageUrl(record);
  imageRecords.set(image, record);
  image.addEventListener("load", () => {
    picture.classList.add("is-loaded");
    picture.setAttribute("aria-busy", "false");
  }, { once: true });
  image.addEventListener("error", () => onImageError(image), { once: true });
  picture.append(image);
  const meta = node("div", "card__meta");
  meta.append(node("span", "card__number", `CARD ${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`));
  meta.append(node("h3", "card__title", record.title));
  if (CONFIG.list.showSummary) meta.append(node("p", "card__summary", record.summary));
  if (CONFIG.list.showTypeBadge) {
    const badge = node("span", "card__badge", record.type);
    const tone = [...record.type].reduce((sum, char) => sum + char.codePointAt(0), 0) % 4;
    badge.dataset.tone = String(tone);
    meta.append(badge);
  }
  link.append(picture, meta);
  article.append(link);
  article.append(decoration("star", "card__sparkle card__sparkle--a"));
  article.append(decoration("star-small", "card__sparkle card__sparkle--b"));
  article.append(decoration("star-small", "card__sparkle card__sparkle--c"));
  return article;
}

function loadListedImage(image) {
  const record = imageRecords.get(image);
  if (!record) return;
  if (isSvg(record) && matchMedia("(prefers-reduced-motion: reduce)").matches) {
    void displayImageUrl(record, true).then(url => {
      if (image.isConnected) image.src = url;
    }).catch(error => {
      if (!image.isConnected) return;
      onImageError(image);
      console.warn("[svg] 静止画像を用意できませんでした:", record.file, error);
    });
  } else image.src = image.dataset.src;
}

export function renderList(result, totalRecords) {
  if (imageObserver) imageObserver.disconnect();
  const grid = document.querySelector("#cardGrid");
  const first = (result.page - 1) * result.pageSize;
  grid.replaceChildren(...result.pageCards.map((card, index) => createCard(card, first + index, result.filtered.length, index === 0)));
  const count = document.querySelector("#listCount");
  if (result.filtered.length) {
    count.textContent = `${result.filtered.length}件中 ${first + 1}–${first + result.pageCards.length}件を表示 · ${result.page} / ${result.pageCount}ページ`;
  } else {
    count.textContent = totalRecords === 0 ? "カードはまだありません" : "該当するカードは 0 件です";
  }
  const empty = document.querySelector("#listEmpty");
  empty.hidden = result.filtered.length !== 0;
  empty.querySelector("p").textContent = totalRecords === 0
    ? "まだカードがありません。images/ に画像を置いて、cards.json に追記するのだ。"
    : result.available.length === 0
      ? "公開対象のカードはまだありません。下書きと非表示の設定をご確認ください。"
      : "この条件に合うカードは見つからなかったのだ。ことばや種別を変えてみてください。";
  const folio = document.querySelector("#galleryFolio");
  folio.replaceChildren(
    document.createTextNode(String(result.page).padStart(2, "0")),
    node("span", "", "/"),
    document.createTextNode(String(result.pageCount).padStart(2, "0"))
  );
  renderChips(result);
  renderPagination(result);
  const images = [...grid.querySelectorAll("img[data-src]")];
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const image = entry.target;
        loadListedImage(image);
        observer.unobserve(image);
      }
    }, { rootMargin: "400px" });
    imageObserver = observer;
    for (const image of images) observer.observe(image);
  } else {
    for (const image of images) loadListedImage(image);
  }
}

function renderChips(result) {
  const group = document.querySelector("#typeChips");
  const choices = [{ type: "", count: result.searched.length }, ...result.types.map(type => ({ type, count: result.counts.get(type) || 0 }))];
  group.replaceChildren(...choices.map(({ type, count }) => {
    const button = node("button", "chip");
    button.type = "button";
    button.dataset.type = type;
    button.setAttribute("aria-pressed", String(type === result.selectedType));
    button.append(node("span", "chip__name", type || "すべて"), node("span", "chip__count", String(count)));
    button.setAttribute("aria-label", `${type || "すべて"} ${count}件`);
    return button;
  }));
}

function pageWindow(page, count) {
  if (count <= 7) return Array.from({ length: count }, (_, index) => index + 1);
  const pages = new Set([1, count, page - 1, page, page + 1]);
  if (page <= 3) for (let index = 2; index <= 4; index++) pages.add(index);
  if (page >= count - 2) for (let index = count - 3; index < count; index++) pages.add(index);
  const sorted = [...pages].filter(value => value >= 1 && value <= count).sort((a, b) => a - b);
  const result = [];
  for (const value of sorted) {
    if (result.length && value - result[result.length - 1] > 1) result.push(null);
    result.push(value);
  }
  return result;
}

function renderPagination(result) {
  const pagination = document.querySelector("#pagination");
  pagination.hidden = result.filtered.length === 0;
  const previous = document.querySelector("#prevPage");
  const next = document.querySelector("#nextPage");
  previous.disabled = result.page <= 1;
  next.disabled = result.page >= result.pageCount;
  previous.dataset.page = String(result.page - 1);
  next.dataset.page = String(result.page + 1);
  document.querySelector("#pageButtons").replaceChildren(...pageWindow(result.page, result.pageCount).map(value => {
    if (value === null) {
      const ellipsis = node("span", "pagination__ellipsis", "…");
      ellipsis.setAttribute("aria-hidden", "true");
      return ellipsis;
    }
    const button = node("button", "pagination__number", String(value));
    button.type = "button";
    button.dataset.page = String(value);
    button.setAttribute("aria-label", `${value}ページへ`);
    if (value === result.page) button.setAttribute("aria-current", "page");
    return button;
  }));
}

export function renderDetail(record, index, total) {
  const image = document.querySelector("#detailArt");
  const missing = document.querySelector("#detailMissing");
  const stage = document.querySelector("#stage");
  stage.setAttribute("aria-busy", "true");
  const url = imageUrl(record);
  const request = ++detailRequest;
  const stillSvg = isSvg(record) && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let expectedUrl = url;
  image.width = record.width;
  image.height = record.height;
  image.alt = record.alt;
  image.hidden = stillSvg;
  missing.hidden = true;
  missing.textContent = "画像を読み込めませんでした。ファイル名をご確認ください。";
  image.onload = () => {
    if (request !== detailRequest || image.getAttribute("src") !== expectedUrl) return;
    image.hidden = false;
    missing.hidden = true;
    stage.setAttribute("aria-busy", "false");
  };
  image.onerror = () => {
    if (request !== detailRequest || image.getAttribute("src") !== expectedUrl) return;
    image.hidden = true;
    missing.hidden = false;
    stage.setAttribute("aria-busy", "false");
    console.warn("[detail] 画像を読み込めませんでした:", expectedUrl);
  };
  if (stillSvg) {
    image.removeAttribute("src");
    void displayImageUrl(record, true).then(staticUrl => {
      if (request !== detailRequest) return;
      expectedUrl = staticUrl;
      image.src = staticUrl;
    }).catch(error => {
      if (request !== detailRequest) return;
      image.hidden = true;
      missing.hidden = false;
      stage.setAttribute("aria-busy", "false");
      missing.textContent = "SVG を静止できませんでした。詳細説明をご覧ください。";
      console.warn("[svg] モーション低減用の静止画像を作れませんでした:", record.file, error);
    });
  } else image.src = url;
  document.querySelector("#detailHeading").textContent = record.title;
  document.querySelector("#detailTitle").textContent = record.title;
  document.querySelector("#detailSummary").textContent = record.summary || "未設定";
  document.querySelector("#detailDescription").textContent = record.description || "未設定";
  document.querySelector("#detailType").textContent = record.type;
  document.querySelector("#detailIndex").textContent = `${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
  const badges = document.querySelector("#detailBadges");
  const type = node("span", "detail__badge", record.type);
  const entries = [type];
  if (record.draft && CONFIG.detail.showDraftBadge) entries.push(node("span", "detail__badge detail__badge--draft", "下書き · 要確認"));
  badges.replaceChildren(...entries);
  const links = document.querySelector("#detailLinks");
  if (record.links.length === 0) {
    links.replaceChildren(node("span", "detail__unset", "未設定"));
  } else {
    links.replaceChildren(...record.links.map(link => {
      const row = node("span", "detail__link");
      row.append(decoration(link.kind === "other" ? "link" : link.kind, "detail__link-icon"));
      row.append(node("span", "detail__link-label", link.label));
      const anchor = node("a", "", link.url);
      anchor.href = link.url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      row.append(anchor);
      return row;
    }));
  }
  const credit = document.querySelector("#detailCredit");
  credit.hidden = !CONFIG.detail.showCredit || !record.credit;
  credit.textContent = record.credit ? `Credit: ${record.credit}` : "";
  document.querySelector("#copyStatus").textContent = "";
  applyStageRect(record);
}

export function renderDetailNavigation(record, order) {
  const index = order.findIndex(card => card.id === record.id);
  const previous = index > 0 ? order[index - 1] : null;
  const next = index >= 0 && index < order.length - 1 ? order[index + 1] : null;
  const previousButton = document.querySelector("#detailPrev");
  const nextButton = document.querySelector("#detailNext");
  previousButton.disabled = !previous;
  nextButton.disabled = !next;
  previousButton.dataset.id = previous?.id || "";
  nextButton.dataset.id = next?.id || "";
  previousButton.setAttribute("aria-label", previous ? `前のカード：${previous.title}` : "前のカードはありません");
  nextButton.setAttribute("aria-label", next ? `次のカード：${next.title}` : "次のカードはありません");
  const position = index < 0 ? "—" : `${index + 1} / ${order.length}`;
  document.querySelector("#detailPosition").textContent = position;
  if (index >= 0) document.querySelector("#detailIndex").textContent = `${String(index + 1).padStart(2, "0")} / ${String(order.length).padStart(2, "0")}`;
}

export function applyStageRect(record) {
  const box = stageBox(innerWidth, innerHeight, CONFIG);
  const art = artRect(box, record.width / record.height);
  const detail = document.querySelector("#detailView");
  const stage = document.querySelector("#stage");
  const values = {
    "--stage-left": box.left, "--stage-top": box.top,
    "--stage-w": box.w, "--stage-h": box.h,
    "--stage-header-h": CONFIG.stage.headerH
  };
  for (const [name, value] of Object.entries(values)) detail.style.setProperty(name, `${value}px`);
  for (const [name, value] of Object.entries({
    "--art-left": art.left - box.left, "--art-top": art.top - box.top,
    "--art-w": art.w, "--art-h": art.h
  })) stage.style.setProperty(name, `${value}px`);
  return { box, art };
}

export function showLoadError(error) {
  document.querySelector("#listView").hidden = true;
  document.querySelector("#detailView").hidden = true;
  document.querySelector("#notFound").hidden = true;
  document.querySelector("#loadError").hidden = false;
  document.querySelector("#loadErrorDetail").textContent = error.message || "時間をおいて、もう一度お試しください。";
}

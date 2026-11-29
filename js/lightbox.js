// 詳細からだけ開く原寸ダイアログ。変更は拡大・前後移動・フォーカス復帰に影響します。
import { CONFIG } from "./config.js";
import { imageUrl } from "./data.js";
import { displayImageUrl, isSvg } from "./svg-static.js";

export function createLightbox(getOrder) {
  let cards = [];
  const dialog = document.querySelector("#lightbox");
  const app = document.querySelector("#app");
  const image = document.querySelector("#lightboxArt");
  const missing = document.querySelector("#lightboxMissing");
  const viewport = document.querySelector("#lightboxViewport");
  const title = document.querySelector("#lightboxTitle");
  const caption = document.querySelector("#lightboxCaption");
  const previous = document.querySelector("#lightboxPrev");
  const next = document.querySelector("#lightboxNext");
  const zoom = document.querySelector("#lightboxZoom");
  const closeButton = document.querySelector("#lightboxClose");
  let current = -1;
  let focusBefore = null;
  let overflowBefore = "";
  let pointerStart = null;
  let lastTap = 0;
  let warmed = [];
  let sourceRequest = 0;

  function setZoom(actual) {
    dialog.classList.toggle("is-actual", actual);
    zoom.setAttribute("aria-pressed", String(actual));
    zoom.textContent = actual ? "全体表示" : "100%";
    viewport.scrollTo({ left: 0, top: 0 });
  }

  function preloadAdjacent() {
    warmed = [];
    const amount = CONFIG.detail.preloadNeighbors;
    const active = current;
    const request = sourceRequest;
    for (let offset = 1; offset <= amount; offset++) {
      for (const index of [current - offset, current + offset]) {
        if (index < 0 || index >= cards.length) continue;
        const card = cards[index];
        const warmImage = url => {
          if (current !== active || sourceRequest !== request) return;
          const warm = new Image();
          warm.decoding = "async";
          warm.src = url;
          warmed.push(warm);
        };
        if (isSvg(card) && matchMedia("(prefers-reduced-motion: reduce)").matches) {
          void displayImageUrl(card, true).then(warmImage).catch(error => console.warn("[svg] 隣接画像を静止化できませんでした:", card.file, error));
        } else warmImage(imageUrl(card));
      }
    }
  }

  function show(index) {
    if (index < 0 || index >= cards.length) return;
    current = index;
    const card = cards[current];
    title.textContent = card.title;
    caption.textContent = card.alt;
    image.alt = card.alt;
    image.width = card.width;
    image.height = card.height;
    const request = ++sourceRequest;
    const stillSvg = isSvg(card) && matchMedia("(prefers-reduced-motion: reduce)").matches;
    image.hidden = stillSvg;
    missing.hidden = true;
    viewport.setAttribute("aria-busy", "true");
    missing.textContent = "原寸画像を読み込めませんでした。ファイル名をご確認ください。";
    zoom.disabled = false;
    const url = imageUrl(card);
    let expectedUrl = url;
    image.onload = () => {
      if (request !== sourceRequest || image.getAttribute("src") !== expectedUrl) return;
      image.hidden = false;
      missing.hidden = true;
      viewport.setAttribute("aria-busy", "false");
    };
    image.onerror = () => {
      if (request !== sourceRequest || image.getAttribute("src") !== expectedUrl) return;
      image.hidden = true;
      missing.hidden = false;
      viewport.setAttribute("aria-busy", "false");
      zoom.disabled = true;
      console.warn("[lightbox] 原寸画像を読み込めませんでした:", expectedUrl);
    };
    if (stillSvg) {
      image.removeAttribute("src");
      void displayImageUrl(card, true).then(staticUrl => {
        if (request !== sourceRequest) return;
        expectedUrl = staticUrl;
        image.src = staticUrl;
      }).catch(error => {
        if (request !== sourceRequest) return;
        image.hidden = true;
        missing.hidden = false;
        viewport.setAttribute("aria-busy", "false");
        missing.textContent = "SVG を静止できませんでした。詳細説明をご覧ください。";
        zoom.disabled = true;
        console.warn("[svg] 原寸画像の静止版を作れませんでした:", card.file, error);
      });
    } else image.src = url;
    previous.disabled = current === 0;
    next.disabled = current === cards.length - 1;
    setZoom(false);
    preloadAdjacent();
  }

  function open(card) {
    cards = getOrder(card);
    const index = cards.findIndex(item => item.id === card.id);
    if (index === -1) return;
    focusBefore = document.activeElement;
    overflowBefore = document.body.style.overflow;
    show(index);
    dialog.showModal();
    app.inert = true;
    document.body.style.overflow = "hidden";
    closeButton.focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  function cleanup() {
    app.inert = false;
    document.body.style.overflow = overflowBefore;
    sourceRequest++;
    image.removeAttribute("src");
    image.hidden = false;
    missing.hidden = true;
    viewport.setAttribute("aria-busy", "false");
    zoom.disabled = false;
    warmed = [];
    setZoom(false);
    if (focusBefore?.isConnected) focusBefore.focus();
  }

  dialog.addEventListener("close", cleanup);
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("click", event => { if (event.target === dialog) close(); });
  closeButton.addEventListener("click", close);
  previous.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  zoom.addEventListener("click", () => setZoom(!dialog.classList.contains("is-actual")));
  viewport.addEventListener("dblclick", () => { if (!image.hidden) setZoom(!dialog.classList.contains("is-actual")); });
  viewport.addEventListener("pointerdown", event => {
    pointerStart = { x: event.clientX, y: event.clientY, type: event.pointerType };
  });
  viewport.addEventListener("pointerup", event => {
    if (!pointerStart) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.25) show(current + (dx < 0 ? 1 : -1));
    else if (pointerStart.type === "touch" && Math.hypot(dx, dy) < 20) {
      const now = performance.now();
      if (now - lastTap < 300) {
        if (!image.hidden) setZoom(!dialog.classList.contains("is-actual"));
        lastTap = 0;
      }
      else lastTap = now;
    }
    pointerStart = null;
  });
  dialog.addEventListener("keydown", event => {
    if (event.key === "ArrowRight") { event.preventDefault(); show(current + 1); }
    if (event.key === "ArrowLeft") { event.preventDefault(); show(current - 1); }
    if ((event.key === "+" || event.key === "=") && !zoom.disabled) {
      event.preventDefault();
      setZoom(!dialog.classList.contains("is-actual"));
    }
    if (event.key !== "Tab") return;
    const focusable = [...dialog.querySelectorAll("button:not(:disabled)")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  function refreshMotion() {
    if (dialog.open && current >= 0) show(current);
  }
  return { open, close, refreshMotion, get isOpen() { return dialog.open; } };
}

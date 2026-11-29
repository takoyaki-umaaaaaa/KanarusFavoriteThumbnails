// 一覧の一つのグリッドだけで傾きと帯状グレアを委譲します。変更はカードの手触りにだけ影響します。
import { CONFIG } from "./config.js";

export function getListMaxTilt(coarse = false) {
  return coarse ? Math.min(CONFIG.effects.tiltListCoarse, CONFIG.effects.tiltList * .6) : CONFIG.effects.tiltList;
}

export function bindListTilt(grid) {
  const coarse = matchMedia("(pointer: coarse)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let active = null;
  let touchStartX = null;
  let touchCard = null;

  function reset(card = active) {
    if (!card) return;
    card.classList.remove("is-active");
    for (const [name, value] of Object.entries({
      "--rx": "0deg", "--ry": "0deg", "--card-scale": "1",
      "--glare-x": "0%", "--glare-y": "0%",
      "--glare-opacity": "0", "--shadow-opacity": "0"
    })) card.style.setProperty(name, value);
    if (card === active) active = null;
  }

  function onMove(event) {
    if (reduced.matches) { reset(); return; }
    const card = event.target.closest(".card");
    if (!card || !grid.contains(card)) { reset(); return; }
    if (coarse.matches && event.pointerType === "touch") {
      if (touchStartX === null || Math.abs(event.clientX - touchStartX) <= 24) return;
      card.dataset.dragged = "true";
    }
    if (active && active !== card) reset(active);
    active = card;
    const rect = card.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1));
    const ny = Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1));
    const max = getListMaxTilt(coarse.matches);
    card.classList.add("is-active");
    card.style.setProperty("--ry", `${nx * max}deg`);
    card.style.setProperty("--rx", `${-ny * max}deg`);
    card.style.setProperty("--card-scale", "1.02");
    card.style.setProperty("--glare-x", `${nx * 38}%`);
    card.style.setProperty("--glare-y", `${ny * 38}%`);
    card.style.setProperty("--glare-opacity", String(.45 + Math.abs(nx) * .35));
    card.style.setProperty("--shadow-opacity", String(Math.max(Math.abs(nx), Math.abs(ny))));
  }

  function onDown(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = event.clientX;
    touchCard = event.target.closest(".card");
    touchCard?.removeAttribute("data-dragged");
  }
  function onUp(event) {
    if (event.pointerType !== "touch") return;
    touchStartX = null;
    reset();
    const card = touchCard;
    touchCard = null;
    setTimeout(() => card?.removeAttribute("data-dragged"), 0);
  }
  const onLeave = () => reset();
  grid.addEventListener("pointermove", onMove);
  grid.addEventListener("pointerleave", onLeave);
  grid.addEventListener("pointerdown", onDown);
  grid.addEventListener("pointerup", onUp);
  grid.addEventListener("pointercancel", onUp);
  return () => {
    grid.removeEventListener("pointermove", onMove);
    grid.removeEventListener("pointerleave", onLeave);
    grid.removeEventListener("pointerdown", onDown);
    grid.removeEventListener("pointerup", onUp);
    grid.removeEventListener("pointercancel", onUp);
    reset();
  };
}

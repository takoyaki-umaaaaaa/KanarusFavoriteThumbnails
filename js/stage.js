// 一覧の着地点・開封演出・詳細の額が共有する座標契約。DOM を参照せず、画面寸法と設定だけから決めます。
export function stageBox(vw, vh, cfg) {
  const compact = vw < 900;
  const padX = compact ? 16 : 40;
  const padB = compact ? 24 : 40;
  const headerH = cfg.stage.headerH;
  // 左余白も引いて情報列380pxを確保し、指定の最大幅920pxを実際に適用する。
  const availW = compact
    ? vw - padX * 2
    : Math.min(vw * cfg.stage.widthRatio, vw - padX - cfg.stage.minInfoW, cfg.stage.maxWidth);
  const availH = compact ? vh * 0.46 : vh - headerH - padB;
  const aspect = cfg.stage.aspect;
  let w = Math.max(0, availW);
  let h = w / aspect;
  if (h > availH) {
    h = Math.max(0, availH);
    w = h * aspect;
  }
  return {
    left: compact ? (vw - w) / 2 : padX,
    top: headerH + (availH - h) / 2 + cfg.stage.yOffset,
    w, h
  };
}

export function artRect(box, aspect) {
  let w = box.w;
  let h = w / aspect;
  if (h > box.h) {
    h = box.h;
    w = h * aspect;
  }
  return {
    left: box.left + (box.w - w) / 2,
    top: box.top + (box.h - h) / 2,
    w, h
  };
}

// §0/§5 の呼称差を吸収する窓口。引数の aspect はカードの width / height。
export function stageRect(vw, vh, cfg, aspect) {
  return artRect(stageBox(vw, vh, cfg), aspect);
}

// 詳細板だけの透明な描画余白。額と画像の着地点は動かさず、傾いた板を額の外でも描けるようにする。
export function detailCanvasBox(box, art, maxTiltDegrees, cfg) {
  const angle = Math.abs(maxTiltDegrees) * Math.PI / 180;
  const longestSide = Math.max(art.w, art.h);
  const pad = Math.max(cfg.effects.detailOverscanMin,
    longestSide * (Math.sin(angle) / 2 + cfg.effects.detailOverscanExtra));
  return {
    left: box.left - pad, top: box.top - pad,
    w: box.w + pad * 2, h: box.h + pad * 2, pad
  };
}

// 画面内にある額だけ、傾いた板が固定ヘッダーに潜らないように下へ逃がす。
export function headerSafeShift(projectedTop, stageTop, stageHeight, viewportHeight, cfg, headerBottom = cfg.stage.headerH) {
  if (stageTop < 0 || stageTop + stageHeight > viewportHeight) return 0;
  return Math.max(0, headerBottom + cfg.effects.detailSafeGap - projectedTop);
}

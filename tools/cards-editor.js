// file:// で画像とJSONを読み、カードを編集・差分自動保存・検証・書き出しします。変更はローカル編集画面だけに影響します。
(() => {
  "use strict";

  const STORAGE_KEY = "douni:editor:draft:v1";
  const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const IMAGE_EXTENSION = /\.(png|jpe?g|svg)$/i;
  const fields = {
    id: "idField", file: "fileField", width: "widthField", height: "heightField",
    title: "titleField", summary: "summaryField", description: "descriptionField",
    type: "typeField", tags: "tagsField", alt: "altField", date: "dateField",
    credit: "creditField", draft: "draftField", render: "renderField"
  };
  const byId = id => document.getElementById(id);
  const elements = Object.fromEntries(Object.entries(fields).map(([key, id]) => [key, byId(id)]));
  let baseCards = [];
  let cards = [];
  let selectedIndex = -1;
  let incompleteOnly = false;
  let savedDraft = null;
  let sessionDirty = false;
  let saveTimer = 0;
  const files = new Map();
  const objectUrls = new Set();

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function status(message, error = false) {
    const target = byId("importStatus");
    target.textContent = message;
    target.classList.toggle("is-error", error);
  }
  function saveStatus(message) { byId("saveStatus").textContent = message; }
  function el(tag, className, text) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function fileName(name) { return name.normalize("NFC").replace(/^images\//, ""); }
  function encodePath(value) { return value.split("/").map(part => encodeURIComponent(part)).join("/"); }
  function stemOf(file) {
    const name = file.split("/").pop();
    return name.slice(0, name.length - (name.match(/\.[^.]+$/)?.[0].length || 0));
  }
  function slugFromFilename(file) {
    const name = stemOf(file);
    const slug = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "").replace(/-+/g, "-").slice(0, 64).replace(/-+$/, "");
    return /[^\x00-\x7f]/.test(name) && !/[a-z]/.test(slug) ? "" : slug;
  }
  function textSlug(value) {
    return String(value).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "").replace(/-+/g, "-").slice(0, 64).replace(/-+$/, "");
  }
  function nextImageId(used) {
    let maximum = 0;
    for (const id of used) {
      const match = /^img-(\d+)$/.exec(id);
      if (match) maximum = Math.max(maximum, Number(match[1]));
    }
    let candidate;
    do { maximum++; candidate = `img-${String(maximum).padStart(4, "0")}`; }
    while (used.has(candidate));
    return candidate;
  }
  function uniqueId(base, used) {
    let id = base.slice(0, 64).replace(/-+$/, "") || nextImageId(used);
    let suffix = 2;
    while (used.has(id)) {
      const tail = `-${suffix++}`;
      id = `${base.slice(0, 64 - tail.length).replace(/-+$/, "")}${tail}`;
    }
    used.add(id);
    return id;
  }

  function normalizeCard(raw, index, used) {
    const record = clone(raw);
    record.file = fileName(typeof record.file === "string" ? record.file : "");
    if (!ID_PATTERN.test(record.id)) {
      const legacy = String(record.id || "");
      record.id = uniqueId(textSlug(legacy) || slugFromFilename(record.file) || nextImageId(used), used);
      if (legacy) record.legacyId = legacy;
    }
    if (!Array.isArray(record.links)) {
      record.links = typeof record.url === "string" && record.url.trim()
        ? [{ label: "リンク", kind: "other", url: record.url.trim() }] : [];
    }
    delete record.url;
    record.links = record.links.map(link => ({
      label: typeof link?.label === "string" ? link.label : "",
      kind: ["youtube", "x", "other"].includes(link?.kind) ? link.kind : "",
      url: typeof link?.url === "string" ? link.url : ""
    }));
    record.title = typeof record.title === "string" ? record.title : "";
    record.summary = typeof record.summary === "string" ? record.summary : "";
    record.description = typeof record.description === "string" ? record.description : "";
    record.type = typeof record.type === "string" ? record.type : "";
    record.tags = Array.isArray(record.tags) ? record.tags.filter(tag => typeof tag === "string") : [];
    record.alt = typeof record.alt === "string" ? record.alt : "";
    record.date = typeof record.date === "string" ? record.date : "";
    record.credit = typeof record.credit === "string" ? record.credit : "";
    record.width = Number.isInteger(record.width) ? record.width : 0;
    record.height = Number.isInteger(record.height) ? record.height : 0;
    record.draft = record.draft !== false;
    if (/\.svg$/i.test(record.file)) record.render = record.render === "3d" ? "3d" : "css";
    if (!record.id) record.id = uniqueId(slugFromFilename(record.file) || nextImageId(used), used);
    return record;
  }

  function normalizeCards(input) {
    const originals = Array.isArray(input) ? input : input?.cards;
    if (!Array.isArray(originals)) throw new Error("cards 配列を持つJSONを選んでください。");
    const used = new Set(originals.map(record => record?.id).filter(id => ID_PATTERN.test(id)));
    return originals.map((record, index) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error(`${index + 1}件目がカードではありません。`);
      return normalizeCard(record, index, used);
    });
  }

  function readSaved() {
    try {
      const value = localStorage.getItem(STORAGE_KEY);
      if (!value) return null;
      const parsed = JSON.parse(value);
      const valid = parsed?.version === 1 && parsed.patches && typeof parsed.patches === "object"
        && Array.isArray(parsed.added) && parsed.added.every(card => card && typeof card.id === "string" && typeof card.file === "string")
        && Array.isArray(parsed.removed) && parsed.removed.every(id => typeof id === "string");
      if (!valid) saveStatus("保存済み差分の形式が不正です。破棄するか、元のJSONを再度開いてください。");
      return valid ? parsed : null;
    } catch (error) {
      saveStatus(`前回の差分を読めませんでした: ${error.message}`);
      return null;
    }
  }
  function applySaved(base, draft) {
    if (!draft) return base.map(clone);
    const removed = new Set(draft.removed);
    const restored = base.filter(card => !removed.has(card.id)).map(card => ({ ...clone(card), ...(draft.patches[card.id] || {}) }));
    const known = new Set(restored.map(card => card.id));
    const knownFiles = new Set(restored.map(card => card.file.normalize("NFC")));
    for (const card of draft.added) {
      const file = card.file.normalize("NFC");
      if (known.has(card.id) || knownFiles.has(file)) continue;
      restored.push(clone(card));
      known.add(card.id);
      knownFiles.add(file);
    }
    return restored;
  }
  function diff() {
    const baseline = new Map(baseCards.map(card => [card.id, card]));
    const ids = new Set(cards.map(card => card.id));
    const removed = baseCards.length ? baseCards.filter(card => !ids.has(card.id)).map(card => card.id)
      : [...(savedDraft?.removed || [])];
    const patches = baseCards.length ? {} : { ...(savedDraft?.patches || {}) };
    const added = [];
    for (const card of cards) {
      const original = baseline.get(card.id);
      if (!original) { added.push(card); continue; }
      const change = {};
      for (const key of new Set([...Object.keys(original), ...Object.keys(card)])) {
        if (JSON.stringify(card[key]) !== JSON.stringify(original[key])) change[key] = card[key];
      }
      if (Object.keys(change).length) patches[card.id] = change;
    }
    return { version: 1, patches, added, removed };
  }
  function saveDraft() {
    const draft = diff();
    const changed = Object.keys(draft.patches).length + draft.added.length + draft.removed.length;
    try {
      if (changed) localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
      else localStorage.removeItem(STORAGE_KEY);
      savedDraft = changed ? draft : null;
      saveStatus(changed ? `差分を自動保存しました（${changed}項目）` : "差分はありません。元のJSONはこの端末に保存しません。");
    } catch (error) {
      saveStatus(`自動保存できません。cards.json を書き出してください: ${error.message}`);
    }
  }
  function scheduleSave() {
    sessionDirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 250);
  }

  function validLink(link) {
    if (!link.label.trim() || !["youtube", "x", "other"].includes(link.kind)) return false;
    try {
      const url = new URL(link.url);
      if (url.protocol !== "https:" || url.username || url.password) return false;
      if (link.kind === "youtube") return ["www.youtube.com", "youtu.be"].includes(url.hostname);
      if (link.kind === "x") return ["x.com", "twitter.com"].includes(url.hostname);
      return true;
    } catch { return false; }
  }
  function issues(card) {
    const problems = [];
    if (typeof card.id !== "string" || !ID_PATTERN.test(card.id)) problems.push("IDは半角小文字・数字・ハイフンで最大64文字にしてください。");
    if (cards.filter(item => item.id === card.id).length > 1) problems.push("同じIDが複数のカードにあります。");
    if (!card.file || !IMAGE_EXTENSION.test(card.file) || card.file.startsWith("/")
      || card.file.startsWith("images/") || card.file.split("/").some(part => part === "." || part === "..")) {
      problems.push("画像ファイルは images/ からの相対名と拡張子 png/jpg/jpeg/svg が必要です。");
    }
    if (/[#?%&+]/.test(card.file.split("/").pop())) problems.push("ファイル名に予約文字があります。make-cards --rename で実ファイルも変更してください。");
    if (!Number.isInteger(card.width) || card.width < 1 || !Number.isInteger(card.height) || card.height < 1) problems.push("幅と高さを入力してください。");
    if (!card.title.trim()) problems.push("タイトルを入力してください。");
    if (!card.summary.trim()) problems.push("概要を入力してください。");
    if (!card.description.trim()) problems.push("詳細説明を入力してください。");
    if (!card.type.trim()) problems.push("種別を入力してください（自由入力できます）。");
    if (!card.alt.trim()) problems.push("画像を見て、色・構図・文字を含むaltを入力してください。");
    if (card.date) {
      const timestamp = Date.parse(`${card.date}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(card.date) || !Number.isFinite(timestamp)
        || new Date(timestamp).toISOString().slice(0, 10) !== card.date) {
        problems.push("日付は実在する YYYY-MM-DD にするか空欄にしてください。");
      }
    }
    for (const [index, link] of card.links.entries()) if (!validLink(link)) problems.push(`${index + 1}番目のURLはラベル・種別・HTTPSのホストを確認してください。`);
    return problems;
  }
  function visibleIndices() {
    return cards.map((_, index) => index).filter(index => !incompleteOnly || issues(cards[index]).length);
  }

  function previewSource(card) {
    const chosen = files.get(card.file.normalize("NFC"));
    if (chosen) return chosen.url;
    if (!card.file || card.file.startsWith("/") || card.file.split("/").includes("..")) return "";
    return new URL(`../images/${encodePath(card.file)}`, document.baseURI).href;
  }
  function preview(card) {
    const image = byId("previewImage");
    const missing = byId("previewMissing");
    const source = previewSource(card);
    image.alt = card.alt.trim() || "alt が未入力の画像プレビュー";
    missing.hidden = true;
    image.hidden = false;
    image.onload = () => { image.hidden = false; missing.hidden = true; };
    image.onerror = () => { image.hidden = true; missing.hidden = false; };
    if (source) image.src = source;
    else { image.removeAttribute("src"); image.hidden = true; missing.hidden = false; }
    byId("previewCaption").textContent = card.alt.trim() || "alt 未入力 — 画像を見て説明を書いてください。";
  }

  function renderList() {
    const list = byId("cardList");
    const indices = visibleIndices();
    list.replaceChildren(...indices.map(index => {
      const card = cards[index];
      const li = el("li");
      const button = el("button", "editor__item");
      button.type = "button";
      button.dataset.index = String(index);
      if (index === selectedIndex) button.setAttribute("aria-current", "true");
      const thumb = el("span", "editor__thumb");
      const image = el("img");
      image.alt = "";
      image.loading = "lazy";
      const source = previewSource(card);
      if (source) image.src = source;
      thumb.append(image);
      const copy = el("span", "editor__item-copy");
      copy.append(el("span", "editor__item-title", card.title || card.file || "名称未入力"));
      copy.append(el("span", "editor__item-file", card.file || "ファイル名未入力"));
      const problems = issues(card);
      const label = el("span", `editor__item-state${problems.length ? "" : " is-complete"}`,
        problems.length ? `未入力・要確認 ${problems.length}項目` : "入力済み");
      copy.append(label);
      button.append(thumb, copy);
      li.append(button);
      return li;
    }));
    byId("recordCount").textContent = `${indices.length} / ${cards.length} 件を表示`;
    const missing = cards.filter(card => issues(card).length).length;
    byId("missingCount").textContent = `未入力 ${missing} 件`;
  }
  function renderSuggestions() {
    const types = [...new Set(cards.map(card => card.type.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
    byId("typeSuggestions").replaceChildren(...types.map(type => {
      const option = el("option");
      option.value = type;
      return option;
    }));
  }
  function renderLinks() {
    const holder = byId("linksList");
    const card = cards[selectedIndex];
    holder.replaceChildren(...card.links.map((link, index) => {
      const row = el("div", "editor__link-row");
      row.dataset.index = String(index);
      const label = el("label", "", "ラベル");
      const labelInput = el("input");
      labelInput.type = "text";
      labelInput.dataset.field = "label";
      labelInput.value = link.label;
      label.append(labelInput);
      const kindLabel = el("label", "", "種別");
      const select = el("select");
      select.dataset.field = "kind";
      for (const [value, text] of [["youtube", "YouTube"], ["x", "X"], ["other", "その他"]]) {
        const option = el("option", "", text);
        option.value = value;
        select.append(option);
      }
      select.value = link.kind;
      kindLabel.append(select);
      const urlLabel = el("label", "", "URL（https）");
      const urlInput = el("input");
      urlInput.type = "url";
      urlInput.dataset.field = "url";
      urlInput.value = link.url;
      urlLabel.append(urlInput);
      const remove = el("button", "", "×");
      remove.type = "button";
      remove.dataset.remove = String(index);
      remove.setAttribute("aria-label", `${index + 1}番目のURLを削除`);
      row.append(label, kindLabel, urlLabel, remove);
      return row;
    }));
  }
  function renderValidation() {
    const holder = byId("validationList");
    if (selectedIndex < 0) { holder.replaceChildren(); return; }
    const problems = issues(cards[selectedIndex]);
    holder.replaceChildren(...(problems.length ? problems.map(message => el("li", "is-error", message))
      : [el("li", "", "必須項目の入力はそろっています。画像・権利とリンクの事実関係は目で確認してください。")]));
    byId("altCount").textContent = `${[...cards[selectedIndex].alt].length} 文字`;
  }
  function showSelection() {
    const card = cards[selectedIndex];
    byId("noSelection").hidden = Boolean(card);
    byId("editorFields").hidden = !card;
    if (!card) { renderList(); return; }
    for (const [key, input] of Object.entries(elements)) {
      if (key === "tags") input.value = card.tags.join("、");
      else if (key === "draft") input.checked = card.draft;
      else if (key === "render") input.value = card.render === "3d" ? "3d" : "css";
      else input.value = card[key] ?? "";
    }
    byId("renderLabel").hidden = !/\.svg$/i.test(card.file);
    byId("currentPosition").textContent = `${selectedIndex + 1} / ${cards.length}`;
    preview(card);
    renderLinks();
    renderSuggestions();
    renderValidation();
    renderList();
  }
  function updateSelected() {
    if (selectedIndex < 0) return;
    const card = cards[selectedIndex];
    byId("renderLabel").hidden = !/\.svg$/i.test(card.file);
    byId("previewCaption").textContent = card.alt.trim() || "alt 未入力 — 画像を見て説明を書いてください。";
    byId("altCount").textContent = `${[...card.alt].length} 文字`;
    renderValidation();
    renderList();
    scheduleSave();
  }

  async function readFileText(file) {
    if (typeof file.text === "function") return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
  }
  function parseSvgDimensions(source) {
    const opening = source.match(/<svg\b[^>]*>/i)?.[0];
    if (!opening) return null;
    const attribute = name => opening.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(['"])(.*?)\\1`, "i"))?.[2];
    const values = attribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (values?.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) {
      return { width: Math.round(values[2]), height: Math.round(values[3]) };
    }
    const length = value => {
      const match = value?.trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
      return match ? Number(match[1]) : 0;
    };
    const width = length(attribute("width"));
    const height = length(attribute("height"));
    return width > 0 && height > 0 ? { width: Math.round(width), height: Math.round(height) } : null;
  }
  async function decodedSize(url) {
    const image = new Image();
    image.src = url;
    try {
      if (typeof image.decode === "function") await image.decode();
      else await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      });
      return { width: image.naturalWidth, height: image.naturalHeight };
    } catch { return { width: 0, height: 0 }; }
  }
  async function fileDimensions(file, url) {
    if (/\.svg$/i.test(file.name)) {
      const size = parseSvgDimensions(await readFileText(file));
      if (size) return size;
      return decodedSize(url);
    }
    if (/\.png$/i.test(file.name)) {
      const buffer = await file.slice(0, 24).arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.length >= 24 && bytes.subarray(0, 8).every((value, index) => value === [137,80,78,71,13,10,26,10][index])) {
        const view = new DataView(buffer);
        return { width: view.getUint32(16), height: view.getUint32(20) };
      }
    }
    if (/\.jpe?g$/i.test(file.name)) {
      const buffer = await file.slice(0, Math.min(file.size, 524288)).arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes[0] === 255 && bytes[1] === 216) {
        const view = new DataView(buffer);
        const sof = new Set([192,193,194,195,197,198,199,201,202,203,205,206,207]);
        let offset = 2;
        while (offset < bytes.length) {
          if (bytes[offset] !== 255) { offset++; continue; }
          while (bytes[offset] === 255) offset++;
          const marker = bytes[offset++];
          if (marker === 217 || marker === 218) break;
          if (marker === 1 || marker >= 208 && marker <= 215) continue;
          if (offset + 2 > bytes.length) break;
          const length = view.getUint16(offset);
          if (length < 2 || offset + length > bytes.length) break;
          if (sof.has(marker) && length >= 7) return { height: view.getUint16(offset + 3), width: view.getUint16(offset + 5) };
          offset += length;
        }
      }
    }
    return decodedSize(url);
  }

  async function addFolder(list) {
    const inputFiles = [...list];
    if (!inputFiles.length) return;
    for (const item of files.values()) {
      URL.revokeObjectURL(item.url);
      objectUrls.delete(item.url);
    }
    files.clear();
    let added = 0;
    let ignoredSample = 0;
    let failed = 0;
    const used = new Set(cards.map(card => card.id));
    for (const file of inputFiles) {
      const rawPath = file.webkitRelativePath || file.name;
      const segments = rawPath.split("/");
      const relative = fileName(segments.length > 1 ? segments.slice(1).join("/") : segments[0]);
      if (relative.split("/").includes("_sample")) { ignoredSample++; continue; }
      if (!IMAGE_EXTENSION.test(relative)) continue;
      const url = URL.createObjectURL(file);
      objectUrls.add(url);
      files.set(relative, { file, url });
      if (cards.some(card => card.file.normalize("NFC") === relative)) continue;
      let size;
      try { size = await fileDimensions(file, url); }
      catch { size = { width: 0, height: 0 }; }
      if (!size.width || !size.height) failed++;
      const id = uniqueId(slugFromFilename(relative) || nextImageId(used), used);
      cards.push({
        id, file: relative, title: `（仮）${stemOf(relative)}`, summary: "", description: "",
        type: "その他", links: [], tags: [], alt: "", date: "",
        width: size.width, height: size.height, credit: "", draft: true,
        ...(/\.svg$/i.test(relative) ? { render: "css" } : {})
      });
      added++;
    }
    if (selectedIndex < 0 && cards.length) selectedIndex = 0;
    showSelection();
    scheduleSave();
    status(`画像 ${inputFiles.length}件を確認し、新規 ${added}件を下書きに追加しました。_sample除外 ${ignoredSample}件、寸法要確認 ${failed}件。`);
    if (inputFiles.some(file => /[#?%&+]/.test(file.name))) {
      status(`追加 ${added}件。# ? % & + を含むファイル名があります。node tools/make-cards.mjs --rename で変更してください。`, true);
    }
  }

  async function loadJson(file) {
    const pending = diff();
    const edits = Object.keys(pending.patches).length + pending.added.length + pending.removed.length;
    if (edits && !window.confirm("現在の未書き出し編集を新しいJSONに重ねて読み込みますか？")) return;
    clearTimeout(saveTimer);
    if (sessionDirty) saveDraft();
    let source;
    try { source = JSON.parse(await readFileText(file)); }
    catch (error) { status(`JSONを読めませんでした: ${error.message}`, true); return; }
    let normalized;
    try { normalized = normalizeCards(source); }
    catch (error) { status(`JSONの形式を確認してください: ${error.message}`, true); return; }
    const before = cards.filter(card => !baseCards.some(original => original.id === card.id));
    baseCards = normalized.map(clone);
    cards = applySaved(baseCards, savedDraft);
    const knownFiles = new Set(cards.map(card => card.file));
    for (const record of before) if (!knownFiles.has(record.file)) { cards.push(record); knownFiles.add(record.file); }
    selectedIndex = cards.length ? 0 : -1;
    sessionDirty = false;
    showSelection();
    scheduleSave();
    status(`${file.name} から ${normalized.length}件を読み込みました。未登録画像と保存差分を重ね、同じファイルはJSONの記録を優先しました。`);
  }

  async function exportCards() {
    if (!baseCards.length && savedDraft && Object.keys(savedDraft.patches).length) {
      status("前回の既存カードへの差分があります。元の cards.json を開いてから書き出してください。", true);
      return;
    }
    clearTimeout(saveTimer);
    saveDraft();
    const incomplete = cards.filter(card => issues(card).length).length;
    if (incomplete && !window.confirm(`未入力・要確認が ${incomplete} 件あります。公開前の下書きとして書き出しますか？`)) return;
    const ordered = cards.map(clone).sort((a, b) => a.id.localeCompare(b.id, "en"));
    const payload = { version: 2, updatedAt: new Date().toISOString().slice(0, 10), cards: ordered };
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "cards.json";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status(`cards.json を ${ordered.length} 件で書き出しました。公開前に alt・URL・権利を確認してください。`);
  }

  function discard() {
    if (!window.confirm("ブラウザに自動保存した差分と、JSONに未収録の画像レコードを破棄しますか？")) return;
    let storageError = null;
    try { localStorage.removeItem(STORAGE_KEY); }
    catch (error) { storageError = error; }
    savedDraft = null;
    baseCards = baseCards.map(clone);
    cards = baseCards.map(clone);
    selectedIndex = cards.length ? 0 : -1;
    sessionDirty = false;
    showSelection();
    status("自動保存データを破棄しました。必要なら cards.json をもう一度開いてください。");
    saveStatus(storageError ? `画面上の差分を破棄しました。保存先にはアクセスできません: ${storageError.message}` : "差分はありません。");
  }

  function select(index) {
    if (index < 0 || index >= cards.length) return;
    selectedIndex = index;
    showSelection();
  }
  function navigate(direction) {
    const indices = visibleIndices();
    if (!indices.length) return;
    const position = indices.indexOf(selectedIndex);
    const next = indices[Math.min(indices.length - 1, Math.max(0, position + direction))];
    select(next);
    byId("cardList").querySelector(`[data-index="${next}"]`)?.focus({ preventScroll: true });
  }

  function onField(event) {
    if (selectedIndex < 0) return;
    const input = event.target;
    const key = Object.keys(fields).find(name => elements[name] === input);
    if (!key) return;
    const card = cards[selectedIndex];
    if (key === "draft") card.draft = input.checked;
    else if (key === "tags") card.tags = input.value.split(/[、,]/).map(tag => tag.trim()).filter(Boolean);
    else if (key === "width" || key === "height") card[key] = Number(input.value) || 0;
    else if (key === "file") card.file = fileName(input.value);
    else card[key] = input.value;
    if (key === "file") preview(card);
    if (key === "alt") byId("previewImage").alt = card.alt.trim() || "alt が未入力の画像プレビュー";
    if (key === "type") renderSuggestions();
    updateSelected();
  }

  function wireEvents() {
    byId("folderButton").addEventListener("click", () => byId("folderInput").click());
    byId("jsonButton").addEventListener("click", () => byId("jsonInput").click());
    byId("folderInput").addEventListener("change", event => { void addFolder(event.target.files); event.target.value = ""; });
    byId("jsonInput").addEventListener("change", event => {
      if (event.target.files[0]) void loadJson(event.target.files[0]);
      event.target.value = "";
    });
    byId("exportButton").addEventListener("click", () => { void exportCards(); });
    byId("discardButton").addEventListener("click", discard);
    byId("incompleteOnly").addEventListener("change", event => { incompleteOnly = event.target.checked; renderList(); });
    byId("cardList").addEventListener("click", event => {
      const button = event.target.closest("button[data-index]");
      if (button) select(Number(button.dataset.index));
    });
    for (const input of Object.values(elements)) {
      input.addEventListener("input", onField);
      input.addEventListener("change", onField);
    }
    byId("linksList").addEventListener("input", event => {
      const row = event.target.closest(".editor__link-row");
      if (!row || selectedIndex < 0) return;
      const link = cards[selectedIndex].links[Number(row.dataset.index)];
      link[event.target.dataset.field] = event.target.value;
      updateSelected();
    });
    byId("linksList").addEventListener("change", event => {
      if (event.target.dataset.field !== "kind") return;
      const row = event.target.closest(".editor__link-row");
      if (!row || selectedIndex < 0) return;
      cards[selectedIndex].links[Number(row.dataset.index)].kind = event.target.value;
      updateSelected();
    });
    byId("linksList").addEventListener("click", event => {
      const button = event.target.closest("button[data-remove]");
      if (!button || selectedIndex < 0) return;
      cards[selectedIndex].links.splice(Number(button.dataset.remove), 1);
      renderLinks();
      updateSelected();
    });
    byId("addLinkButton").addEventListener("click", () => {
      if (selectedIndex < 0) return;
      cards[selectedIndex].links.push({ label: "", kind: "other", url: "" });
      renderLinks();
      byId("linksList").querySelector(".editor__link-row:last-child input")?.focus();
      updateSelected();
    });
    const zone = byId("dropZone");
    zone.addEventListener("click", () => byId("jsonInput").click());
    zone.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); byId("jsonInput").click(); }
    });
    zone.addEventListener("dragover", event => { event.preventDefault(); zone.classList.add("is-dragover"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-dragover"));
    zone.addEventListener("drop", event => {
      event.preventDefault();
      zone.classList.remove("is-dragover");
      const file = [...event.dataTransfer.files].find(item => /\.json$/i.test(item.name));
      if (file) void loadJson(file);
      else status("cards.json をドロップしてください。画像はフォルダ選択から投入できます。", true);
    });
    document.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void exportCards();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || !["j", "k"].includes(event.key)) return;
      if (event.target.closest("input,textarea,select,[contenteditable]")) return;
      if (event.target.closest("button") && !byId("cardList").contains(event.target)) return;
      event.preventDefault();
      navigate(event.key === "j" ? 1 : -1);
    });
    window.addEventListener("beforeunload", () => { clearTimeout(saveTimer); saveDraft(); for (const url of objectUrls) URL.revokeObjectURL(url); });
  }

  function start() {
    savedDraft = readSaved();
    if (savedDraft) {
      cards = savedDraft.added.map(clone);
      status("前回の差分があります。cards.json を開くと既存カードへの編集を復元します。");
    }
    selectedIndex = cards.length ? 0 : -1;
    wireEvents();
    showSelection();
  }

  start();
})();

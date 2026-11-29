// GitHub Pages でも直リンク・再読み込み・一覧条件の共有が動くハッシュ経路。変更は全画面のURLに影響します。
export function parseRoute(hash = location.hash) {
  const value = (hash || "#/").replace(/^#/, "");
  const separator = value.indexOf("?");
  const path = separator === -1 ? value : value.slice(0, separator);
  const params = new URLSearchParams(separator === -1 ? "" : value.slice(separator + 1));
  if (path === "/" || path === "") return { name: "list", params };
  if (path.startsWith("/card/") && path.length > 6) {
    try { return { name: "card", id: decodeURIComponent(path.slice(6)), params }; }
    catch { return { name: "notfound", params }; }
  }
  return { name: "notfound", params };
}

export function routeHash(route, opening, detail3d) {
  const incoming = new URLSearchParams(route.params || undefined);
  const params = new URLSearchParams();
  if (route.name !== "card") {
    params.set("q", incoming.get("q") ?? "");
    params.set("type", incoming.get("type") ?? "");
    params.set("page", incoming.get("page") ?? "1");
  }
  params.set("fx", opening ? "1" : "0");
  params.set("d3", detail3d ? "1" : "0");
  const path = route.name === "card" ? `/card/${encodeURIComponent(route.id)}` : "/";
  return `#${path}?${params.toString()}`;
}

export function listHash(list, opening, detail3d) {
  const params = new URLSearchParams({ q: list.q, type: list.type, page: String(list.page) });
  return routeHash({ name: "list", params }, opening, detail3d);
}

export function replaceRouteFlags(route, opening, detail3d) {
  history.replaceState(null, "", routeHash(route, opening, detail3d));
}

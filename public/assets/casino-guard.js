/* Esconde jogos do catálogo antigo que o agregador atual não oferece.
   O catálogo permitido vem do backend (Syssoft); jogos fora dele dariam "Jogo não encontrado". */
(function () {
  "use strict";
  var CACHE_KEY = "bd_casino_catalog_v1";
  var allowed = null;

  function loadCatalog() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        var c = JSON.parse(raw);
        if (Date.now() - c.ts < 5 * 60 * 1000) return Promise.resolve(new Set(c.slugs));
      }
    } catch (e) {}
    return fetch("/api/gateway/casino/games", { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var games = d && d.games ? d.games : [];
        var slugs = games.map(function (g) { return g.slug; }).filter(Boolean);
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), slugs: slugs })); } catch (e) {}
        return new Set(slugs);
      })
      .catch(function () { return null; });
  }

  function slugOf(href) {
    var rest = String(href || "").split("/cassino/jogo/")[1] || "";
    try { rest = decodeURIComponent(rest); } catch (e) {}
    return rest.split("?")[0].split("#")[0].replace(/\/+$/, "");
  }

  function ensureStyle() {
    if (document.getElementById("bd-casino-guard-style")) return;
    var st = document.createElement("style");
    st.id = "bd-casino-guard-style";
    // !important sobrevive aos re-renders do React
    st.textContent = "[data-bd-unknown]{display:none!important}";
    document.head.appendChild(st);
  }

  function hideUnknown() {
    if (!allowed) return;
    ensureStyle();
    document.querySelectorAll('a[href*="/cassino/jogo/"]').forEach(function (a) {
      var slug = slugOf(a.getAttribute("href"));
      if (!slug || allowed.has(slug)) return;
      a.setAttribute("data-bd-unknown", "1");
      var item = a.closest('[class*="categoryGameItem"]');
      if (item) item.setAttribute("data-bd-unknown", "1");
    });
  }

  loadCatalog().then(function (set) {
    allowed = set;
    if (!allowed || !allowed.size) return;
    hideUnknown();
    new MutationObserver(hideUnknown).observe(document.body, { childList: true, subtree: true });
  });
})();

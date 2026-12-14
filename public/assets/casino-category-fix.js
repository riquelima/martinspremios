/* Recupera a página de categoria do cassino quando o app mostra
   "Categoria não encontrada" mesmo tendo os dados. Lê o catálogo embutido e
   renderiza os jogos da categoria com links para a página de cada jogo. */
(function () {
  "use strict";

  function currentSlug() {
    var m = location.pathname.match(/\/cassino\/categorias\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function catalog() {
    try {
      var nd = JSON.parse(document.getElementById("__NEXT_DATA__").textContent);
      var qs = (nd && nd.props && nd.props.pageProps && nd.props.pageProps.dehydratedState && nd.props.pageProps.dehydratedState.queries) || [];
      for (var i = 0; i < qs.length; i++) {
        var d = qs[i] && qs[i].state && qs[i].state.data;
        if (d && d.categories && d.games) return d;
      }
    } catch (e) {}
    return null;
  }

  function fallbackEl() {
    var divs = document.querySelectorAll("div");
    for (var i = 0; i < divs.length; i++) {
      var t = (divs[i].textContent || "").trim();
      if (t === "Categoria não encontrada" || t === "Nenhum jogo ativo nesta categoria") return divs[i];
    }
    return null;
  }

  function card(game) {
    var a = document.createElement("a");
    a.href = "/cassino/jogo/" + encodeURIComponent(game.slug);
    a.style.cssText = "display:flex;flex-direction:column;text-decoration:none;color:#fff;border-radius:12px;overflow:hidden;background:#141a2a";
    var img = document.createElement("img");
    img.src = game.image || "/assets/brand/logo.png";
    img.alt = game.name || "";
    img.loading = "lazy";
    img.style.cssText = "width:100%;aspect-ratio:4/3;object-fit:cover;background:#0b1020";
    img.onerror = function () { this.onerror = null; this.src = "/assets/brand/logo.png"; };
    var label = document.createElement("span");
    label.textContent = game.name || "";
    label.style.cssText = "font:600 12px system-ui;padding:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    a.appendChild(img);
    a.appendChild(label);
    return a;
  }

  function render() {
    var slug = currentSlug();
    if (!slug) return;
    var el = fallbackEl();
    if (!el) return;
    var data = catalog();
    if (!data) return;
    var cat = data.categories[slug];
    if (!cat) return;
    var games = (cat.gameSlugs || []).map(function (gs) { return data.games[gs]; }).filter(Boolean);
    if (!games.length) return;

    var box = document.createElement("div");
    box.setAttribute("data-bd-category", slug);
    box.style.cssText = "padding:14px 12px calc(90px + env(safe-area-inset-bottom,0px))";
    var h = document.createElement("h2");
    h.textContent = cat.name || slug;
    h.style.cssText = "font:800 20px system-ui;color:#fff;margin:4px 0 14px";
    var g = document.createElement("div");
    g.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px";
    games.forEach(function (x) { g.appendChild(card(x)); });
    box.appendChild(h);
    box.appendChild(g);
    el.replaceWith(box);
  }

  setInterval(render, 1200);
})();

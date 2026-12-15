/* Recupera a página do jogo quando a hidratação do app falha:
   lê o catálogo embutido no __NEXT_DATA__, abre a sessão pelo nosso backend e
   monta o iframe do jogo no lugar do "Jogo não encontrado".
   Funciona também na navegação interna (SPA/PWA), observando a URL. */
(function () {
  "use strict";
  var mountedFor = null;
  var tryingFor = null;

  function currentSlug() {
    var m = location.pathname.match(/\/cassino\/jogo\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function catalogGame(slug) {
    try {
      var nd = JSON.parse(document.getElementById("__NEXT_DATA__").textContent);
      var qs = (nd && nd.props && nd.props.pageProps && nd.props.pageProps.dehydratedState && nd.props.pageProps.dehydratedState.queries) || [];
      for (var i = 0; i < qs.length; i++) {
        var d = qs[i] && qs[i].state && qs[i].state.data;
        if (d && d.games && d.games[slug]) return d.games[slug];
      }
    } catch (e) {}
    return null;
  }

  function fallbackParagraph() {
    var ps = document.querySelectorAll("p");
    for (var i = 0; i < ps.length; i++) {
      if ((ps[i].textContent || "").trim() === "Jogo não encontrado") return ps[i];
    }
    return null;
  }

  function mount(game, launchUrl, p) {
    if (!p || !p.parentElement) return;
    var box = p.parentElement;
    box.innerHTML = "";
    box.style.textAlign = "left";
    box.style.padding = "0";
    box.style.gap = "0";

    var bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px;padding:10px 12px;background:#052e16;color:#fff;font:600 13px system-ui;width:100%;box-sizing:border-box";
    var back = document.createElement("button");
    back.type = "button";
    back.setAttribute("aria-label", "Voltar");
    back.textContent = "\u2039";
    back.style.cssText = "background:none;border:0;color:#fff;font-size:26px;line-height:1;cursor:pointer;padding:0 4px";
    back.addEventListener("click", function () {
      if (history.length > 1) history.back();
      else location.href = "/cassino";
    });
    var title = document.createElement("div");
    title.textContent = game.name || "Jogo";
    bar.appendChild(back);
    bar.appendChild(title);

    var iframe = document.createElement("iframe");
    iframe.title = "Jogo de cassino";
    iframe.src = launchUrl;
    iframe.setAttribute("allow", "fullscreen; autoplay");
    iframe.style.cssText = "flex:1;width:100%;border:0;background:#000";

    box.appendChild(bar);
    box.appendChild(iframe);
  }

  function tryRecover() {
    var slug = currentSlug();
    if (!slug || mountedFor === slug || tryingFor === slug) return;
    var p = fallbackParagraph();
    if (!p) return;
    var game = catalogGame(slug);
    if (!game) {
      p.textContent = "Este jogo não está mais disponível.";
      return;
    }
    tryingFor = slug;
    p.textContent = "Abrindo o jogo…";
    fetch("/api/gateway/casino/preinit", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: Number(game.id) }),
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        tryingFor = null;
        if (d && d.launchUrl) {
          mountedFor = slug;
          mount(game, d.launchUrl, p);
        } else {
          p.textContent = "Não foi possível abrir o jogo. Faça login e tente novamente.";
        }
      })
      .catch(function () {
        tryingFor = null;
        p.textContent = "Não foi possível abrir o jogo. Tente novamente.";
      });
  }

  setInterval(tryRecover, 1200);
})();

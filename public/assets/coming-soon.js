/* Na tela inicial, apenas a Rifa está liberada; as demais modalidades mostram "em breve". */
(function () {
  "use strict";
  if (window.__comingSoonInstalled) return;
  window.__comingSoonInstalled = true;

  var RIFA_ROUTE = "/loterias/fazendinha";
  var ALLOWED = [RIFA_ROUTE, "/loterias/popular", "/loterias/instantaneas", "/cassino"];

  function isBlocked(href) {
    if (!href) return false;
    var path = href.split("?")[0].split("#")[0];
    if (ALLOWED.some(function (r) { return path === r || path.indexOf(r + "/") === 0; })) return false;
    return (
      path.indexOf("/loterias") === 0 ||
      path.indexOf("/cassino") === 0 ||
      path.indexOf("/esportes") === 0 ||
      path.indexOf("/prev-market") === 0 ||
      path.indexOf("/bingo") === 0
    );
  }

  function injectStyles() {
    if (document.getElementById("bd-soon-styles")) return;
    var st = document.createElement("style");
    st.id = "bd-soon-styles";
    st.textContent =
      ".bd-soon-overlay{position:fixed;inset:0;z-index:5000;background:rgba(10,20,40,.45);display:flex;align-items:center;justify-content:center;padding:24px;opacity:0;transition:opacity .2s}" +
      ".bd-soon-overlay.show{opacity:1}" +
      ".bd-soon-card{width:100%;max-width:360px;background:#fff;border-radius:24px;padding:26px 22px 20px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.28);transform:translateY(14px) scale(.98);transition:transform .24s cubic-bezier(.34,1.35,.64,1);font-family:inherit}" +
      ".bd-soon-overlay.show .bd-soon-card{transform:none}" +
      ".bd-soon-logo{width:64px;height:64px;border-radius:18px;background:#f0fdf4;border:1px solid #dcfce7;display:grid;place-items:center;margin:0 auto 14px;overflow:hidden}" +
      ".bd-soon-logo img{width:100%;height:100%;object-fit:contain}" +
      ".bd-soon-card h3{margin:0 0 6px;font-size:20px;color:#333}" +
      ".bd-soon-card p{margin:0 0 18px;font-size:14px;line-height:1.45;color:#808080}" +
      ".bd-soon-actions{display:flex;flex-direction:column;gap:8px}" +
      ".bd-soon-btn{display:flex;align-items:center;justify-content:center;width:100%;padding:13px 16px;border-radius:12px;border:1px solid transparent;background:#16a34a;color:#fff;font-weight:700;font-size:14px;text-decoration:none;cursor:pointer}" +
      ".bd-soon-btn:active{background:#166534}" +
      ".bd-soon-btn.ghost{background:#fff;border-color:#e5e5e5;color:#333}" +
      ".bd-soon-btn.ghost:active{background:#f2f2f2}" +
      ".bd-soon-close{position:absolute;top:14px;right:14px;width:32px;height:32px;border:none;background:transparent;color:#808080;font-size:20px;cursor:pointer}" +
      ".bd-soon-card{position:relative}";
    document.head.appendChild(st);
  }

  var overlay = null;

  function close() {
    if (!overlay) return;
    var el = overlay;
    overlay = null;
    el.classList.remove("show");
    setTimeout(function () { el.remove(); }, 220);
  }

  function show() {
    injectStyles();
    close();
    var el = document.createElement("div");
    el.className = "bd-soon-overlay";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Em breve");
    el.innerHTML =
      '<div class="bd-soon-card">' +
      '<button class="bd-soon-close" type="button" aria-label="Fechar">×</button>' +
      '<div class="bd-soon-logo"><img src="/assets/brand/logo.png" alt="Banca Diamante" /></div>' +
      "<h3>Em breve</h3>" +
      "<p>Estamos preparando essa modalidade. Por enquanto, <b>Rifas</b>, <b>Jogo do Bicho</b> e <b>Cassino</b> estão liberados.</p>" +
      '<div class="bd-soon-actions">' +
      '<a class="bd-soon-btn" href="' + RIFA_ROUTE + '">Ir para as Rifas</a>' +
      '<button class="bd-soon-btn ghost" type="button" data-close>Entendi</button>' +
      "</div></div>";
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.classList.add("show"); });
    overlay = el;
    el.addEventListener("click", function (ev) {
      if (ev.target === el || ev.target.closest("[data-close]") || ev.target.closest(".bd-soon-close")) close();
    });
    document.addEventListener("keydown", function onKey(ev) {
      if (ev.key === "Escape") { close(); document.removeEventListener("keydown", onKey); }
    });
  }

  document.addEventListener(
    "click",
    function (ev) {
      if (location.pathname !== "/" && location.pathname !== "") return;
      var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      var href = a.getAttribute("href");
      // Bingo: os jogos vêm do agregador dentro do cassino.
      var bingoPath = String(href || "").split("?")[0].split("#")[0];
      if (bingoPath === "/bingo" || bingoPath.indexOf("/bingo/") === 0) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        location.href = "/cassino/categorias/bingo";
        return;
      }
      if (!isBlocked(href)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      show();
    },
    true
  );
})();

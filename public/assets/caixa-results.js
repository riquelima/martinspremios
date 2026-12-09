/* Card com os resultados oficiais das loterias da Caixa na tela de Resultados. */
(function () {
  "use strict";
  if (window.__bdCaixaLoaded) return;
  window.__bdCaixaLoaded = true;

  var COLORS = {
    1001: "#209869", // Mega-Sena
    1002: "#260085", // Quina
    1003: "#930089", // Lotofácil
    1004: "#f78100", // Lotomania
    1005: "#00a859", // Timemania
    1006: "#a61324", // Dupla Sena
  };

  function brl(v) {
    return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  }

  function injectStyles() {
    if (document.getElementById("bd-caixa-styles")) return;
    var st = document.createElement("style");
    st.id = "bd-caixa-styles";
    st.textContent =
      ".bd-caixa-card{background:#fff;border:1px solid #e5e5e5;border-radius:16px;margin:12px 16px 4px;padding:14px 0 12px;box-shadow:0 6px 20px rgba(21,87,192,.06)}" +
      ".bd-caixa-head{display:flex;align-items:center;justify-content:space-between;padding:0 14px 10px}" +
      ".bd-caixa-head b{font-size:15px;color:#333}" +
      ".bd-caixa-live{display:flex;align-items:center;gap:5px;font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#00a63e}" +
      ".bd-caixa-live i{width:7px;height:7px;border-radius:50%;background:#00a63e;display:inline-block;animation:bdPulse 1.6s ease-in-out infinite}" +
      "@keyframes bdPulse{0%,100%{opacity:1}50%{opacity:.35}}" +
      ".bd-caixa-scroll{display:flex;gap:10px;overflow-x:auto;padding:0 14px 4px;scrollbar-width:none}" +
      ".bd-caixa-scroll::-webkit-scrollbar{display:none}" +
      ".bd-caixa-item{flex:0 0 220px;border:1px solid #f2f2f2;border-radius:14px;padding:10px 12px;background:#fafcff}" +
      ".bd-caixa-item .g-name{font-size:11px;font-weight:900;letter-spacing:.05em}" +
      ".bd-caixa-item .g-date{font-size:10px;color:#808080;margin-top:2px}" +
      ".bd-caixa-item .g-balls{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0 6px}" +
      ".bd-caixa-item .g-ball{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:800;color:#fff}" +
      ".bd-caixa-item .g-foot{font-size:10px;color:#808080;line-height:1.3;min-height:24px}" +
      ".bd-caixa-item .g-foot b{color:#333}" +
      ".bd-caixa-empty{font-size:12px;color:#808080;padding:4px 14px 8px}";
    document.head.appendChild(st);
  }

  var card = null;

  function render(items) {
    injectStyles();
    card = document.createElement("div");
    card.className = "bd-caixa-card";
    card.setAttribute("data-bd", "caixa-results");
    var head =
      '<div class="bd-caixa-head"><b>Loterias oficiais</b><span class="bd-caixa-live"><i></i> ao vivo · Caixa</span></div>';
    var body = "";
    if (!items || !items.length) {
      body = '<div class="bd-caixa-empty">Não foi possível carregar os resultados agora.</div>';
    } else {
      body =
        '<div class="bd-caixa-scroll">' +
        items
          .map(function (it) {
            var color = COLORS[it.id] || "#2b7fff";
            var balls = (it.numbers || [])
              .map(function (n) {
                return '<span class="g-ball" style="background:' + color + '">' + String(n).padStart(2, "0") + "</span>";
              })
              .join("");
            var foot = it.acumulado
              ? "<b>Acumulou!</b> Estimativa " + brl(it.estimativa)
              : (it.ganhadores ? it.ganhadores + " ganhador(es)" : "Sem ganhadores") + (it.premio ? " · " + brl(it.premio) : "");
            return (
              '<div class="bd-caixa-item">' +
              '<div class="g-name" style="color:' + color + '">' + it.name + "</div>" +
              '<div class="g-date">Concurso ' + it.numero + " · " + it.date + "</div>" +
              '<div class="g-balls">' + balls + "</div>" +
              '<div class="g-foot">' + foot + "</div>" +
              "</div>"
            );
          })
          .join("") +
        "</div>";
    }
    card.innerHTML = head + body;
  }

  function mount() {
    if (!card) return;
    if (document.querySelector('[data-bd="caixa-results"]')) return;
    var content = document.querySelector('[class*="PageContainer"][class*="pageContent"]') || document.querySelector("main");
    if (!content) return;
    content.insertBefore(card, content.firstChild);
  }

  fetch("/api/gateway/caixa/results", { credentials: "same-origin", cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      render(data && data.items ? data.items : []);
      mount();
      new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
    })
    .catch(function () {
      render([]);
      mount();
    });
})();

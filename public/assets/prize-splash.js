/* Splash de vitória: aparece no login enquanto o prêmio estiver dentro da janela
   (7 dias) e o usuário ainda não tiver sacado o saldo. Uma vez por sessão. */
(function () {
  "use strict";
  if (window.__bdPrizeSplash) return;
  window.__bdPrizeSplash = true;
  if (location.pathname.indexOf("/splash") === 0) return;

  var SESSION_KEY = "bd:prize-splash";
  try {
    if (sessionStorage.getItem(SESSION_KEY) === "1") return;
  } catch (e) {}

  var overlay = null;

  function close() {
    if (!overlay) return;
    var el = overlay;
    overlay = null;
    el.remove();
    try { sessionStorage.setItem(SESSION_KEY, "1"); } catch (e) {}
  }

  function show(prize) {
    if (overlay || document.getElementById("bd-prize-splash")) return;
    var partes = [prize.title, prize.prizeDescription && prize.prizeDescription !== prize.title ? prize.prizeDescription : null].filter(Boolean);
    var titulo = partes.join(" · ");
    overlay = document.createElement("div");
    overlay.id = "bd-prize-splash";
    overlay.style.cssText = "position:fixed;inset:0;z-index:99999;background:#04240f";
    var frame = document.createElement("iframe");
    frame.src =
      "/splash?prize=" + encodeURIComponent(String(prize.prizeCents || 0)) +
      "&ticket=" + encodeURIComponent(String(prize.ticketNumber || "")) +
      (titulo ? "&title=" + encodeURIComponent(titulo) : "");
    frame.style.cssText = "width:100%;height:100%;border:0;display:block;background:#04240f";
    frame.setAttribute("title", "Você ganhou!");
    overlay.appendChild(frame);
    document.body.appendChild(overlay);
  }

  window.addEventListener("message", function (ev) {
    if (ev.data && ev.data.type === "bd:splash-close") close();
  });

  fetch("/api/gateway/prizes/pending", { credentials: "same-origin", cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (b) { if (b && b.ok && b.prize) show(b.prize); })
    .catch(function () {});
})();

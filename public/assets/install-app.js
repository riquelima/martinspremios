/* Convite para instalar o app (PWA/APK) no Android e no iPhone, só depois do login. */
(function () {
  "use strict";
  if (window.__bdInstallLoaded) return;
  window.__bdInstallLoaded = true;

  var ua = navigator.userAgent || "";
  var isAndroid = /Android/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isAndroid && !isIOS) return;

  function isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.matchMedia("(display-mode: minimal-ui)").matches ||
      navigator.standalone === true
    );
  }
  if (isStandalone()) return;

  var DISMISS_KEY = "bd:install-dismissed";
  try {
    var when = Number(localStorage.getItem(DISMISS_KEY) || 0);
    if (when && Date.now() - when < 7 * 24 * 3600 * 1000) return;
  } catch (e) {}

  var deferred = null;
  var authed = false;
  var card = null;
  var overlay = null;

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
  });
  window.addEventListener("appinstalled", function () {
    dismiss(3650);
    hide();
  });

  function dismiss(days) {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() - (days - 7) * 24 * 3600 * 1000));
    } catch (e) {}
  }

  function hide() {
    if (card && card.parentElement) card.remove();
    card = null;
  }

  function injectStyles() {
    if (document.getElementById("bd-install-styles")) return;
    var st = document.createElement("style");
    st.id = "bd-install-styles";
    st.textContent =
      ".bd-install{position:fixed;left:12px;right:12px;bottom:calc(88px + env(safe-area-inset-bottom,0px));z-index:950;max-width:448px;margin-inline:auto;display:flex;align-items:center;gap:10px;padding:10px 12px;background:#fff;border:1px solid #e5e5e5;border-radius:16px;box-shadow:0 10px 30px rgba(21,87,192,.16);font-family:inherit;animation:bdInstallIn .3s cubic-bezier(.34,1.35,.64,1) both}" +
      "@keyframes bdInstallIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}" +
      ".bd-install-logo{width:42px;height:42px;flex:none;border-radius:12px;background:#eff6ff;border:1px solid #dbeafe;overflow:hidden}" +
      ".bd-install-logo img{width:100%;height:100%;object-fit:contain}" +
      ".bd-install-text{flex:1;min-width:0;line-height:1.25}" +
      ".bd-install-text b{display:block;font-size:14px;color:#333}" +
      ".bd-install-text span{display:block;font-size:11px;color:#808080;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".bd-install-btn{border:none;background:#2b7fff;color:#fff;font-weight:700;font-size:13px;padding:9px 14px;border-radius:10px;cursor:pointer;white-space:nowrap}" +
      ".bd-install-btn:active{background:#1447e6}" +
      ".bd-install-x{width:28px;height:28px;flex:none;border:none;background:none;color:#808080;font-size:18px;line-height:1;cursor:pointer;border-radius:50%}" +
      ".bd-install-x:active{background:#f2f2f2}" +
      ".bd-install-overlay{position:fixed;inset:0;z-index:5000;background:rgba(10,20,40,.45);display:flex;align-items:center;justify-content:center;padding:24px;opacity:0;transition:opacity .2s}" +
      ".bd-install-overlay.show{opacity:1}" +
      ".bd-install-modal{width:100%;max-width:360px;background:#fff;border-radius:24px;padding:24px 22px 18px;box-shadow:0 24px 60px rgba(0,0,0,.28);font-family:inherit;transform:translateY(12px) scale(.98);transition:transform .24s cubic-bezier(.34,1.35,.64,1);position:relative}" +
      ".bd-install-overlay.show .bd-install-modal{transform:none}" +
      ".bd-install-modal h3{margin:0 0 4px;font-size:19px;color:#333;text-align:center}" +
      ".bd-install-modal p{margin:0 0 16px;font-size:13px;color:#808080;text-align:center;line-height:1.4}" +
      ".bd-install-step{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-top:1px solid #f2f2f2}" +
      ".bd-install-step:first-of-type{border-top:none}" +
      ".bd-install-step .n{width:26px;height:26px;flex:none;border-radius:50%;background:#dbeafe;color:#1447e6;font-weight:800;font-size:13px;display:grid;place-items:center}" +
      ".bd-install-step .t{font-size:13.5px;color:#333;line-height:1.4}" +
      ".bd-install-step .t b{color:#1447e6}" +
      ".bd-install-step svg{vertical-align:-3px;margin:0 2px}" +
      ".bd-install-ok{margin-top:14px;width:100%;padding:13px 16px;border:none;border-radius:12px;background:#2b7fff;color:#fff;font-weight:700;font-size:14px;cursor:pointer}" +
      ".bd-install-ok:active{background:#1447e6}";
    document.head.appendChild(st);
  }

  var SHARE_ICON =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v13"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  var DOTS_ICON =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  var HOME_ICON =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';

  function showInstructions() {
    injectStyles();
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "bd-install-overlay";
    var iosSteps =
      '<div class="bd-install-step"><span class="n">1</span><span class="t">Abra este site no <b>Safari</b>.</span></div>' +
      '<div class="bd-install-step"><span class="n">2</span><span class="t">Toque no botão <b>Compartilhar</b> ' + SHARE_ICON + ' na barra de baixo.</span></div>' +
      '<div class="bd-install-step"><span class="n">3</span><span class="t">Escolha <b>Adicionar à Tela de Início</b> ' + HOME_ICON + ".</span></div>" +
      '<div class="bd-install-step"><span class="n">4</span><span class="t">Confirme em <b>Adicionar</b>.</span></div>';
    var androidSteps =
      '<div class="bd-install-step"><span class="n">1</span><span class="t">Abra este site no <b>Chrome</b>.</span></div>' +
      '<div class="bd-install-step"><span class="n">2</span><span class="t">Toque no menu <b>' + DOTS_ICON + '</b> no canto superior.</span></div>' +
      '<div class="bd-install-step"><span class="n">3</span><span class="t">Escolha <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</span></div>' +
      '<div class="bd-install-step"><span class="n">4</span><span class="t">Confirme em <b>Instalar</b>.</span></div>';
    overlay.innerHTML =
      '<div class="bd-install-modal" role="dialog" aria-modal="true" aria-label="Como instalar o app">' +
      "<h3>Instalar o app</h3>" +
      "<p>É rapidinho, " + (isIOS ? "pelo Safari" : "pelo Chrome") + ":</p>" +
      (isIOS ? iosSteps : androidSteps) +
      '<button class="bd-install-ok" type="button">Entendi</button>' +
      "</div>";
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add("show"); });
    overlay.addEventListener("click", function (ev) {
      if (ev.target === overlay || ev.target.closest(".bd-install-ok")) closeInstructions();
    });
  }

  function closeInstructions() {
    if (!overlay) return;
    var el = overlay;
    overlay = null;
    el.classList.remove("show");
    setTimeout(function () { el.remove(); }, 220);
  }

  async function onInstall() {
    if (deferred) {
      deferred.prompt();
      try {
        var choice = await deferred.userChoice;
        if (choice && choice.outcome === "accepted") {
          dismiss(3650);
          hide();
        }
      } catch (e) {}
      deferred = null;
      return;
    }
    showInstructions();
  }

  function render() {
    if (card) return;
    injectStyles();
    card = document.createElement("div");
    card.className = "bd-install";
    card.innerHTML =
      '<div class="bd-install-logo"><img src="/assets/brand/logo.png" alt="" /></div>' +
      '<div class="bd-install-text"><b>Baixe o app da Banca Diamante</b><span>Mais rápido, na sua tela inicial</span></div>' +
      '<button class="bd-install-btn" type="button">Instalar</button>' +
      '<button class="bd-install-x" type="button" aria-label="Fechar">×</button>';
    document.body.appendChild(card);
    card.querySelector(".bd-install-btn").addEventListener("click", onInstall);
    card.querySelector(".bd-install-x").addEventListener("click", function () {
      dismiss(7);
      hide();
    });
  }

  function start() {
    fetch("/api/gateway/user", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) {
        if (!r.ok) return;
        authed = true;
        setTimeout(function () {
          if (authed && !isStandalone()) render();
        }, 1800);
      })
      .catch(function () {});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

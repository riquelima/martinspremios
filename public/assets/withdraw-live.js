/* Tela de saque: se o "valor disponível" aparecer zerado mas a carteira tiver saldo
   (PWA retomado de memória com dados velhos), força um recarregamento limpo.
   Só exibe a mensagem certa; não altera saldo nenhum. */
(function () {
  "use strict";
  if (window.__withdrawLiveInstalled) return;
  window.__withdrawLiveInstalled = true;
  if (!/^\/saque\/?/.test(location.pathname)) return;

  var KEY = "bd_wd_live";
  var MAX_ATTEMPTS = 2;

  function readState() {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) || "{}");
    } catch (e) {
      return {};
    }
  }
  function attempts() {
    return Number(readState().count || 0);
  }
  function registerAttempt() {
    var s = readState();
    s.count = Number(s.count || 0) + 1;
    s.ts = Date.now();
    try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }
  function clearAttempts() {
    try { sessionStorage.removeItem(KEY); } catch (e) {}
  }

  function infoEl() {
    var els = document.querySelectorAll("span, div, p");
    for (var i = 0; i < els.length; i++) {
      var t = els[i].textContent || "";
      if (/valor dispon[íi]vel para saque/i.test(t) && t.length < 90) return els[i];
    }
    return null;
  }

  function shownCents(el) {
    var m = /R\$\s*([\d.]+),(\d{2})/.exec(el.textContent || "");
    if (!m) return null;
    return Math.round(Number(m[1].replace(/\./g, "") + "." + m[2]) * 100);
  }

  var inFlight = false;
  function check() {
    if (document.hidden || inFlight) return;
    var el = infoEl();
    if (!el) return;
    var shown = shownCents(el);
    if (shown === null || shown > 0) {
      clearAttempts();
      return;
    }
    if (attempts() >= MAX_ATTEMPTS) return;
    inFlight = true;
    fetch("/api/gateway/wallet/balance", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var cents = d && d.balance && d.balance.value;
        if (typeof cents === "number" && cents > 0) {
          registerAttempt();
          var u = new URL(location.href);
          u.searchParams.set("live", String(Date.now()));
          location.replace(u.toString());
        }
      })
      .catch(function () {})
      .then(function () { inFlight = false; });
  }

  function start() {
    check();
    setInterval(check, 4000);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) check();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

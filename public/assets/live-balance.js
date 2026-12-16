/* Mantém o saldo sempre atualizado: polling curto, retomada ao voltar para a aba e após ações da carteira. */
(function () {
  "use strict";
  if (window.__liveBalanceInstalled) return;
  window.__liveBalanceInstalled = true;

  var API = "/api/gateway";
  var POLL_MS = 5000;
  var lastCents = null;
  var inFlight = false;

  function fmt(cents) {
    return (Number(cents) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function isPlaceholder(el) {
    var t = (el.textContent || "").trim();
    return !t || t.indexOf("**") !== -1 || /^R\$\s*0,00$/.test(t);
  }

  function render(cents) {
    var txt = fmt(cents);
    document.querySelectorAll('[class*="balanceValue"], [class*="balanceAmount"]').forEach(function (el) {
      if (el.children.length) return;
      if (el.textContent.trim() === txt) return;
      var placeholder = isPlaceholder(el);
      el.textContent = txt;
      if (placeholder) el.style.opacity = "1";
    });
    document.querySelectorAll("[data-bd-balance]").forEach(function (el) {
      if (el.textContent !== txt) el.textContent = txt;
    });
  }

  function refresh() {
    if (inFlight || document.hidden) return;
    inFlight = true;
    fetch(API + "/wallet/balance", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        var cents = data && data.balance && data.balance.value;
        if (typeof cents === "number") {
          lastCents = cents;
          render(cents);
        }
      })
      .catch(function () {})
      .then(function () { inFlight = false; });
  }

  function scheduleRefresh() {
    refresh();
    setTimeout(refresh, 500);
    setTimeout(refresh, 1600);
  }

  /* Após qualquer ação da carteira (depósito, saque, aposta, compra), atualiza. */
  var nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var p = nativeFetch.apply(this, arguments);
    if (/\/api\/gateway\/(wallet|user\/wallet)/.test(url) && String((init && init.method) || "GET").toUpperCase() !== "GET") {
      p.then(scheduleRefresh, scheduleRefresh);
    }
    // Quando a cobrança PIX é confirmada (consulta de status), atualiza o saldo na hora.
    if (/\/wallet\/deposit\/status/.test(url)) {
      p.then(function (res) {
        try {
          res.clone().json().then(function (d) {
            var s = JSON.stringify(d || "").toLowerCase();
            if (/paid|pago|confirmed|confirmado|credited/.test(s)) scheduleRefresh();
          }).catch(function () {});
        } catch (e) {}
      }, function () {});
    }
    return p;
  };

  /* Chip de saldo nas telas que não mostram o saldo. */
  function injectChip() {
    if (!/^\/saque\/?/.test(location.pathname)) return;
    if (document.querySelector("[data-bd-balance-chip]")) return;
    var main = document.querySelector('[class*="mainWrapper"]') || document.querySelector("main");
    if (!main) return;
    var chip = document.createElement("div");
    chip.setAttribute("data-bd-balance-chip", "1");
    chip.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:8px;margin:14px 16px 0;padding:12px 14px;" +
      "background:#f0fdf4;border:1px solid #dcfce7;border-radius:14px;font-size:13px;color:#15803d;font-weight:700";
    chip.innerHTML = '<span>Saldo disponível</span><span data-bd-balance>' + (lastCents === null ? "…" : fmt(lastCents)) + "</span>";
    main.insertBefore(chip, main.firstElementChild ? main.firstElementChild.nextSibling : null);
  }

  function tick() {
    injectChip();
    if (lastCents !== null) render(lastCents);
  }

  function start() {
    refresh();
    setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) refresh();
    });
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
    tick();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

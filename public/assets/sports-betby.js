/* Monta o sportsbook Betby na página /esportes (nunca em iframe).
   Config vem do nosso backend: /api/gateway/sports/preinit (logado) ou
   /api/gateway/sports/betby/guest (visitante). */
(function () {
  "use strict";
  if (!/^\/esportes(\/|$)/.test(location.pathname)) return;

  var renderer = null;
  var config = null;
  var started = false;
  var pathAtStart = location.pathname;

  function overlay() {
    var old = document.getElementById("bd-sports-overlay");
    if (old) return old;
    var wrap = document.createElement("div");
    wrap.id = "bd-sports-overlay";
    wrap.style.cssText = "position:fixed;inset:0;z-index:70;background:#0b1020;display:flex;flex-direction:column";

    var bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px;padding:10px 12px;background:#052e16;color:#fff;font:600 13px system-ui";
    var back = document.createElement("button");
    back.type = "button";
    back.setAttribute("aria-label", "Voltar");
    back.textContent = "\u2039";
    back.style.cssText = "background:none;border:0;color:#fff;font-size:26px;line-height:1;cursor:pointer;padding:0 4px";
    back.addEventListener("click", function () {
      if (history.length > 1) history.back();
      else location.href = "/";
    });
    var title = document.createElement("div");
    title.textContent = "Esportes";
    bar.appendChild(back);
    bar.appendChild(title);

    var host = document.createElement("div");
    host.id = "betby";
    // sem display/position/overflow no próprio contêiner (regra da Betby)
    host.style.cssText = "flex:1;width:100%;min-height:0;background:#0b1020";

    wrap.appendChild(bar);
    wrap.appendChild(host);
    document.body.appendChild(wrap);
    return wrap;
  }

  function showMessage(text) {
    var wrap = overlay();
    var host = document.getElementById("betby");
    if (!host) return;
    host.innerHTML = "";
    var box = document.createElement("div");
    box.style.cssText = "height:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;color:#cbd5e1;font:14px system-ui;padding:24px;text-align:center";
    var p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = text;
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "Voltar";
    b.style.cssText = "padding:10px 18px;border-radius:10px;border:0;background:#16a34a;color:#fff;font-weight:700;cursor:pointer";
    b.addEventListener("click", function () { location.href = "/"; });
    box.appendChild(p);
    box.appendChild(b);
    host.appendChild(box);
    return wrap;
  }

  function loadLibrary(url) {
    return new Promise(function (resolve, reject) {
      if (window.BTRenderer) return resolve();
      var s = document.createElement("script");
      s.src = url;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("Falha ao carregar o componente de esportes")); };
      document.head.appendChild(s);
    });
  }

  async function renewToken() {
    if (!config || !config.token_url) throw new Error("visitante");
    var res = await fetch(config.token_url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ lang: config.lang }),
    });
    if (!res.ok) throw new Error("sessão encerrada");
    return (await res.json()).token;
  }

  async function mount(sportsbook) {
    if (renderer) {
      try { renderer.kill(); } catch (e) {}
      renderer = null;
    }
    config = sportsbook;
    overlay();
    await loadLibrary(sportsbook.library_url);
    renderer = new window.BTRenderer().initialize({
      brand_id: sportsbook.brand_id,
      token: sportsbook.token || null,
      themeName: sportsbook.theme_name,
      lang: sportsbook.lang || "pt-br",
      target: document.getElementById("betby"),
      basename: "/esportes",
      onTokenExpired: renewToken,
      onLogin: function () { location.href = "/login"; },
      onRegister: function () { location.href = "/cadastro"; },
      onRecharge: function () { location.href = "/deposito"; },
      onSessionRefresh: function () { relaunch(); },
    });
  }

  async function preinit() {
    var r = await fetch("/api/gateway/sports/preinit", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (r.status === 401) return guest();
    var d = await r.json().catch(function () { return null; });
    if (!r.ok) throw new Error((d && d.message) || "Esportes indisponível");
    return d;
  }

  async function guest() {
    var r = await fetch("/api/gateway/sports/betby/guest?lang=pt-br", { credentials: "same-origin" });
    var d = await r.json().catch(function () { return null; });
    if (!r.ok) throw new Error((d && d.message) || "Esportes indisponível");
    return { sportsbook: d };
  }

  async function relaunch() {
    try {
      var d = await preinit();
      if (d && d.sportsbook) await mount(d.sportsbook);
      else if (d && d.url) location.href = d.url;
      else showMessage("Esportes indisponível no momento.");
    } catch (e) {
      showMessage(e.message || "Esportes indisponível no momento.");
    }
  }

  function start() {
    if (started) return;
    started = true;
    relaunch();
  }

  function teardown() {
    if (renderer) {
      try { renderer.kill(); } catch (e) {}
      renderer = null;
    }
    var wrap = document.getElementById("bd-sports-overlay");
    if (wrap) wrap.remove();
    started = false;
  }

  window.addEventListener("pagehide", teardown);

  // navegação interna (SPA): desmonta ao sair da rota
  setInterval(function () {
    if (location.pathname === pathAtStart) return;
    if (!/^\/esportes(\/|$)/.test(location.pathname)) {
      teardown();
      pathAtStart = location.pathname;
    }
  }, 800);

  function boot() {
    if (/^\/esportes(\/|$)/.test(location.pathname)) start();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();

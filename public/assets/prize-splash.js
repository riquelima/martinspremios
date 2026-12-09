/* Splash de vitória: aparece quando o usuário tem um prêmio liquidado ainda não visto. */
(function () {
  "use strict";
  if (window.__bdPrizeSplash) return;
  window.__bdPrizeSplash = true;
  if (location.pathname.indexOf("/splash") === 0) return;

  function show(prize) {
    if (document.getElementById("bd-prize-splash")) return;
    var wrap = document.createElement("div");
    wrap.id = "bd-prize-splash";
    wrap.style.cssText =
      "position:fixed;inset:0;z-index:99999;background:#04081a;display:flex;flex-direction:column";
    var frame = document.createElement("iframe");
    frame.src = "/splash";
    frame.style.cssText = "flex:1;width:100%;border:0;background:#04081a";
    frame.setAttribute("title", "Você ganhou!");
    var bar = document.createElement("div");
    bar.style.cssText =
      "padding:10px 16px calc(14px + env(safe-area-inset-bottom,0px));background:#04081a;text-align:center";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Continuar";
    btn.style.cssText =
      "background:#f6c453;color:#04081a;border:none;border-radius:12px;padding:13px 22px;font-weight:800;font-size:15px;font-family:inherit;width:100%;max-width:320px";
    btn.addEventListener("click", function () {
      wrap.remove();
      fetch("/api/gateway/prizes/seen", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: prize.id }),
      }).catch(function () {});
    });
    bar.appendChild(btn);
    wrap.appendChild(frame);
    wrap.appendChild(bar);
    document.body.appendChild(wrap);
  }

  function check() {
    fetch("/api/gateway/prizes/pending", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (b) {
        if (b && b.ok && b.prize) show(b.prize);
      })
      .catch(function () {});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", check);
  else check();
})();

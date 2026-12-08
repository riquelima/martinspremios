/* Ativa o push no painel admin (avisa quando chega mensagem no chat). */
(function () {
  "use strict";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;

  function b64ToU8(base64) {
    var pad = "=".repeat((4 - (base64.length % 4)) % 4);
    var b = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(b);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function getReg() {
    try {
      return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } catch (e) {
      return null;
    }
  }

  function setUi(text, disabled) {
    var btn = document.getElementById("pushEnable");
    var el = document.getElementById("pushEnableStatus");
    if (btn) {
      btn.textContent = text;
      btn.disabled = !!disabled;
    }
    if (el) el.textContent = disabled ? "Este dispositivo receberá avisos de novas mensagens." : "";
  }

  async function refresh() {
    var btn = document.getElementById("pushEnable");
    if (!btn) return;
    var reg = await getReg();
    var sub = reg ? await reg.pushManager.getSubscription() : null;
    if (Notification.permission === "granted" && sub) setUi("Notificações ativas", true);
    else if (Notification.permission === "denied") setUi("Notificações bloqueadas", true);
  }

  async function enable() {
    if (Notification.permission !== "granted") {
      var p = await Notification.requestPermission();
      if (p !== "granted") return;
    }
    var reg = await getReg();
    if (!reg) return;
    var keyRes = await fetch("/api/gateway/push/public-key", { credentials: "same-origin" });
    var key = await keyRes.json();
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToU8(key.publicKey),
      });
    }
    var res = await fetch("/api/gateway/admin/push/subscribe", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
    if (res.ok) setUi("Notificações ativas", true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      refresh();
      var b = document.getElementById("pushEnable");
      if (b) b.addEventListener("click", enable);
    });
  } else {
    refresh();
    var b = document.getElementById("pushEnable");
    if (b) b.addEventListener("click", enable);
  }
})();

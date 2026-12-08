/* Registra o service worker e inscreve o dispositivo no Web Push. */
(function () {
  "use strict";
  if (window.__bdPushLoaded) return;
  window.__bdPushLoaded = true;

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
      console.warn("[push] service worker", e);
      return null;
    }
  }

  async function subscribe() {
    var reg = await getReg();
    if (!reg) return;
    if (Notification.permission !== "granted") return;
    try {
      var keyRes = await fetch("/api/gateway/push/public-key", { credentials: "same-origin" });
      if (!keyRes.ok) return;
      var key = await keyRes.json();
      if (!key || !key.publicKey) return;
      var sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToU8(key.publicKey),
        });
      }
      await fetch("/api/gateway/push/subscribe", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
    } catch (e) {
      console.warn("[push] inscrição", e);
    }
  }

  if (Notification.permission === "granted") {
    subscribe();
  } else if (Notification.permission === "default") {
    document.addEventListener(
      "click",
      function once() {
        document.removeEventListener("click", once);
        Notification.requestPermission()
          .then(function (p) {
            if (p === "granted") subscribe();
          })
          .catch(function () {});
      },
      { once: true, capture: true }
    );
  }

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Notification.permission === "granted") subscribe();
  });
})();

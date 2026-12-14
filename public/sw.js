/* Service worker da Banca Diamante: recebe notificações push. */
self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  // limpa caches antigos do app (HTML/JS velhos presos no PWA)
  event.waitUntil(
    (self.caches
      ? self.caches.keys().then(function (keys) {
          return Promise.all(
            keys.map(function (k) {
              return self.caches.delete(k);
            })
          );
        })
      : Promise.resolve()
    ).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("push", function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  var title = data.title || "Banca Diamante";
  var options = {
    body: data.body || "",
    icon: "/assets/brand/icon-192.png",
    badge: "/assets/brand/icon-192.png",
    data: { url: data.url || "/" },
    vibrate: [80, 40, 80],
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async function () {
      var list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if ("focus" in c) {
          try {
            await c.navigate(url);
          } catch (e) {}
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })()
  );
});

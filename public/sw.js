/* Service worker da Banca Diamante: notificações push + fallback offline. */
var OFFLINE_CACHE = "bd-offline-v1";
var OFFLINE_URL = "/offline.html";

self.addEventListener("install", function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then(function (c) { return c.add(new Request(OFFLINE_URL, { cache: "reload" })); })
      .catch(function () {})
  );
});

self.addEventListener("activate", function (event) {
  // limpa caches antigos do app (HTML/JS velhos presos no PWA), mantendo o offline
  event.waitUntil(
    (self.caches
      ? self.caches.keys().then(function (keys) {
          return Promise.all(
            keys.map(function (k) {
              return k === OFFLINE_CACHE ? null : self.caches.delete(k);
            })
          );
        })
      : Promise.resolve()
    ).then(function () {
      return self.clients.claim();
    })
  );
});

// Navegação: rede primeiro; sem conexão mostra a página offline.
self.addEventListener("fetch", function (event) {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(function () {
      return caches.match(OFFLINE_URL).then(function (r) {
        return r || new Response("Sem conexão", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      });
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

/* Foto de perfil: upload pelo ícone do avatar e atualização ao vivo. */
(function () {
  "use strict";
  var API = "/api/gateway/user/avatar";
  var current = null;
  var loaded = false;
  var channel = null;
  var input = null;
  var scheduled = false;

  function toast(msg) {
    var el = document.getElementById("bd-avatar-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "bd-avatar-toast";
      el.style.cssText =
        "position:fixed;left:50%;bottom:calc(90px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);" +
        "background:#1f2937;color:#fff;padding:10px 16px;border-radius:12px;font-size:13px;z-index:9999;" +
        "box-shadow:0 12px 30px rgba(0,0,0,.28);max-width:calc(100vw - 32px);text-align:center;transition:opacity .2s";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.opacity = "0"; }, 2800);
  }

  function containers() {
    return Array.prototype.filter.call(
      document.querySelectorAll('[class*="Avatar-"][class*="avatar"]'),
      function (el) { return !el.closest("nav"); }
    );
  }

  function syncCamera(container, primary) {
    var existing = container.querySelector(".bd-avatar-cam");
    if (!primary || current) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    container.style.position = "relative";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "bd-avatar-cam";
    btn.setAttribute("aria-label", "Trocar foto de perfil");
    btn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display:block">' +
      '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>' +
      '<circle cx="12" cy="13" r="4"/></svg>';
    btn.style.cssText =
      "position:absolute;right:-3px;bottom:-3px;width:28px;height:28px;border-radius:50%;" +
      "background:#2b7fff;color:#fff;border:2px solid #fff;display:grid;place-items:center;" +
      "cursor:pointer;z-index:3;padding:0;box-shadow:0 2px 8px rgba(21,87,192,.35)";
    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (input) input.click();
    });
    container.appendChild(btn);
  }

  function applyAvatar(url) {
    current = url || null;
    containers().forEach(function (c, idx) {
      var mono = c.querySelector('[class*="avatarMonogram"]');
      var img = c.querySelector("img.bd-avatar-img");
      if (current) {
        if (!img) {
          img = document.createElement("img");
          img.className = "bd-avatar-img";
          img.alt = "Foto de perfil";
          c.appendChild(img);
        }
        if (img.getAttribute("src") !== current) img.setAttribute("src", current);
        img.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;z-index:2";
        c.style.position = "relative";
        c.style.overflow = "hidden";
        if (mono && mono.style.display !== "none") mono.style.display = "none";
        if (idx === 0) {
          c.style.cursor = "pointer";
          c.setAttribute("role", "button");
          c.setAttribute("aria-label", "Trocar foto de perfil");
          if (!c.dataset.bdAvatarTap) {
            c.dataset.bdAvatarTap = "1";
            c.addEventListener("click", function (ev) {
              ev.preventDefault();
              ev.stopPropagation();
              if (input) input.click();
            });
          }
        }
      } else {
        if (img) img.remove();
        if (mono && mono.style.display === "none") mono.style.display = "";
        if (idx === 0) {
          c.style.cursor = "";
          c.removeAttribute("role");
          c.removeAttribute("aria-label");
        }
      }
      syncCamera(c, idx === 0);
    });
  }

  function ensureInput() {
    if (input) return;
    input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    // fora da tela em vez de display:none (o Safari do iPhone não abre o seletor em input oculto)
    input.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;";
    document.body.appendChild(input);
    input.addEventListener("change", upload);
  }

  function setBusy(on) {
    var cam = document.querySelector(".bd-avatar-cam");
    if (cam) {
      cam.disabled = !!on;
      cam.style.opacity = on ? "0.55" : "";
    }
    var img = document.querySelector("img.bd-avatar-img");
    if (img) img.style.filter = on ? "brightness(0.65)" : "";
  }

  function showMessage(text) {
    var box = document.querySelector(".bd-avatar-msg");
    if (!box) {
      box = document.createElement("div");
      box.className = "bd-avatar-msg";
      box.style.cssText =
        "margin:12px 16px 0;padding:10px 12px;border-radius:12px;background:#fee2e2;color:#991b1b;" +
        "font-size:13px;font-weight:600;text-align:center";
      var av = containers()[0];
      if (av && av.parentElement) av.parentElement.insertBefore(box, av.nextSibling);
      else document.body.appendChild(box);
    }
    box.textContent = text;
    clearTimeout(box._t);
    box._t = setTimeout(function () { box.remove(); }, 8000);
  }

  function readAndResize(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Não foi possível ler a imagem")); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("Formato não suportado. Use JPG, PNG ou WEBP.")); };
        img.onload = function () {
          try {
            var max = 512;
            var scale = Math.min(1, max / Math.max(img.width, img.height));
            var w = Math.max(1, Math.round(img.width * scale));
            var h = Math.max(1, Math.round(img.height * scale));
            var c = document.createElement("canvas");
            c.width = w;
            c.height = h;
            var ctx = c.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            resolve({
              dataUrl: c.toDataURL("image/jpeg", 0.88),
              name: String(file.name || "avatar").replace(/\.[^.]+$/, "") + ".jpg",
            });
          } catch (e) {
            reject(e);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function upload() {
    var f = input.files && input.files[0];
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) {
      showMessage("Imagem muito grande (máx. 25 MB)");
      input.value = "";
      return;
    }
    setBusy(true);
    readAndResize(f)
      .then(function (media) {
        return fetch(API, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataUrl: media.dataUrl, filename: media.name }),
        }).then(function (res) {
          return res.json().then(function (b) { return { ok: res.ok, b: b }; });
        });
      })
      .then(function (r) {
        if (!r.ok || !r.b.ok) throw new Error((r.b && r.b.message) || "Falha ao enviar a foto");
        applyAvatar(r.b.avatarUrl);
        toast("Foto atualizada");
      })
      .catch(function (e) {
        console.warn("[avatar]", e);
        showMessage(e.message || "Erro ao enviar a foto");
      })
      .then(function () {
        setBusy(false);
        input.value = "";
      });
  }

  function subscribe(rt) {
    if (channel || !rt || !rt.topic) return;
    var loadClient = window.supabase
      ? Promise.resolve()
      : new Promise(function (resolve, reject) {
          var s = document.createElement("script");
          s.src = "/assets/supabase-browser.js";
          s.onload = resolve;
          s.onerror = reject;
          document.head.appendChild(s);
        });
    loadClient
      .then(function () {
        var sb = window.supabase.createClient(rt.url, rt.key);
        channel = sb.channel(rt.topic, { config: { broadcast: { self: false } } });
        channel.on("broadcast", { event: "avatar_updated" }, function (ev) {
          if (ev.payload && ev.payload.avatarUrl) applyAvatar(ev.payload.avatarUrl);
        });
        channel.subscribe();
      })
      .catch(function () {});
  }

  function load() {
    fetch(API, { credentials: "same-origin", cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (b) {
        if (!b || !b.ok) return;
        loaded = true;
        applyAvatar(b.avatarUrl);
        subscribe(b.realtime);
      })
      .catch(function () {});
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      if (loaded) applyAvatar(current);
    }, 250);
  }

  function start() {
    ensureInput();
    load();
    setInterval(load, 20000);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) load();
    });
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

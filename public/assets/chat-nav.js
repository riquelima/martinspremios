/* Adiciona o item "Chat" centralizado na barra de navegação do app. */
(function () {
  "use strict";
  if (window.__chatNavInstalled) return;
  window.__chatNavInstalled = true;

  var CHAT_ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="currentColor" viewBox="0 0 256 256" aria-hidden="true">' +
    '<path d="M216,48H40A16,16,0,0,0,24,64V224a15.88,15.88,0,0,0,9.68,14.66A16.14,16.14,0,0,0,40,240a15.88,15.88,0,0,0,10.36-3.84l.1-.09L80,208h136a16,16,0,0,0,16-16V64A16,16,0,0,0,216,48ZM216,192H76.53L40,223.31V64H216Z"></path></svg>';

  function findNav() {
    return document.querySelector("nav[aria-label='Navegação principal']") || document.querySelector("nav");
  }

  // O app não conhece a rota /chat: marcamos o item como selecionado (pílula + cor)
  // usando as mesmas classes do menu, derivadas do próprio item.
  function setSelected(chat, on) {
    var btnCls = Array.prototype.find.call(chat.classList, function (c) { return /__menuButton$/.test(c); });
    if (!btnCls) return;
    var prefix = btnCls.replace(/__menuButton$/, "");
    var SEL = prefix + "__selected";
    var IND = prefix + "__activeIndicator";
    if (on) {
      if (!chat.classList.contains(SEL)) chat.classList.add(SEL);
      chat.setAttribute("aria-current", "page");
      if (!chat.querySelector("." + CSS.escape(IND))) {
        var span = document.createElement("span");
        span.className = IND;
        chat.insertBefore(span, chat.firstChild);
      }
    } else {
      chat.classList.remove(SEL);
      chat.removeAttribute("aria-current");
      var ind = chat.querySelector("." + CSS.escape(IND));
      if (ind) ind.remove();
    }
  }

  var animating = false;
  function syncSelected(chat) {
    if (animating) return;
    setSelected(chat, location.pathname.indexOf("/chat") === 0);
  }

  function syncChatLabel(chat) {
    syncSelected(chat);
    var nav = chat.parentElement;
    if (!nav) return;
    var ref = Array.prototype.find.call(
      nav.querySelectorAll('a[class*="menuButton"]'),
      function (a) { return a !== chat; }
    );
    if (!ref) return;
    if (chat.style.width !== ref.style.width) chat.style.width = ref.style.width;
    if (chat.style.padding !== ref.style.padding) chat.style.padding = ref.style.padding;
    var refLabel = ref.querySelector('[class*="menuLabel"]');
    var myLabel = chat.querySelector('[class*="menuLabel"]');
    if (refLabel && myLabel) {
      if (myLabel.style.opacity !== refLabel.style.opacity) myLabel.style.opacity = refLabel.style.opacity;
      if (myLabel.style.height !== refLabel.style.height) myLabel.style.height = refLabel.style.height;
      myLabel.style.overflow = refLabel.style.overflow || "hidden";
      var hidden = refLabel.getAttribute("aria-hidden");
      if (hidden) myLabel.setAttribute("aria-hidden", hidden);
      else myLabel.removeAttribute("aria-hidden");
    }
  }

  function inject() {
    var nav = findNav();
    if (!nav) return;
    var existing = nav.querySelector('a[href="/chat"]');
    if (existing) {
      syncChatLabel(existing);
      return;
    }

    var items = Array.prototype.filter.call(nav.children, function (el) {
      return el.tagName === "A" || el.tagName === "BUTTON";
    });
    if (items.length < 3) return;

    var ref = items.find(function (el) {
      return !el.getAttribute("aria-current") && !/selected/i.test(el.className.toString());
    }) || items[0];
    var chat = ref.cloneNode(true);
    chat.setAttribute("href", "/chat");
    chat.setAttribute("aria-label", "Chat");
    chat.removeAttribute("aria-current");
    chat.removeAttribute("data-chat-injected");

    // remove indicador de ativo e classes de seleção (inclusive no próprio link)
    function cleanClasses(node) {
      Array.prototype.slice.call(node.classList).forEach(function (c) {
        if (/selected|active/i.test(c) && !/menuButton/i.test(c)) node.classList.remove(c);
      });
    }
    cleanClasses(chat);
    chat.querySelectorAll(".activeIndicator, [class*='activeIndicator']").forEach(function (n) { n.remove(); });
    Array.prototype.forEach.call(chat.querySelectorAll("*"), function (n) {
      cleanClasses(n);
    });

    // ícone
    var svg = chat.querySelector("svg");
    if (svg) svg.outerHTML = CHAT_ICON;

    // rótulo
    var label = chat.querySelector("[class*='menuLabel']");
    if (label) {
      label.textContent = "Chat";
      label.removeAttribute("aria-hidden");
      label.style.opacity = "";
      label.style.height = "";
    } else {
      Array.prototype.forEach.call(chat.querySelectorAll("span"), function (n) { n.textContent = ""; });
      var span = document.createElement("span");
      span.textContent = "Chat";
      chat.appendChild(span);
    }

    var middle = Math.floor(items.length / 2);
    nav.insertBefore(chat, items[middle]);

    chat.addEventListener("click", function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      // marca o Chat como selecionado durante a transição, como nos demais itens
      animating = true;
      setSelected(chat, true);
      var oldSel = nav.querySelector('[class*="menuButton"][class*="__selected"]');
      if (oldSel && oldSel !== chat) {
        Array.prototype.slice.call(oldSel.classList).forEach(function (c) {
          if (/__selected$/.test(c)) oldSel.classList.remove(c);
        });
      }
      animateToChat(chat, function () {
        location.href = "/chat";
      });
    });

    startSyncLoop();
  }

  function startSyncLoop() {
    if (window.__chatNavRaf) return;
    var loop = function () {
      window.__chatNavRaf = requestAnimationFrame(loop);
      if (document.hidden) return;
      var c = document.querySelector('nav a[href="/chat"]');
      if (c) syncChatLabel(c);
    };
    window.__chatNavRaf = requestAnimationFrame(loop);
  }

  function animateToChat(chat, done) {
    var nav = chat.parentElement;
    var active = nav && nav.querySelector('[class*="activeIndicator"]');
    var fromEl = active ? active.parentElement : null;
    if (!nav || !fromEl || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      done();
      return;
    }
    var nr = nav.getBoundingClientRect();
    var from = fromEl.getBoundingClientRect();
    var to = chat.getBoundingClientRect();
    if (!from.width || !to.width) {
      done();
      return;
    }
    var pill = document.createElement("span");
    pill.style.cssText =
      "position:absolute;pointer-events:none;border-radius:9999px;background:#dcfce7;z-index:0;" +
      "left:" + (from.left - nr.left) + "px;top:" + (from.top - nr.top) + "px;" +
      "width:" + from.width + "px;height:" + from.height + "px";
    nav.appendChild(pill);
    active.style.opacity = "0";

    // escurece o conteúdo suavemente antes da troca de página, evitando o flash branco
    var overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:#f2f2f2;z-index:990;pointer-events:none;opacity:0";
    document.body.appendChild(overlay);
    overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 320,
      easing: "ease-in",
      fill: "forwards",
    });

    var dx = to.left - from.left;
    var dy = to.top - from.top;
    var anim = pill.animate(
      [
        { transform: "translate(0,0) scaleX(1)" },
        { transform: "translate(" + dx + "px," + dy + "px) scaleX(" + to.width / from.width + ")" },
      ],
      { duration: 360, easing: "cubic-bezier(0.34, 1.35, 0.64, 1)", fill: "forwards" }
    );
    var navigated = false;
    var go = function () {
      if (navigated) return;
      navigated = true;
      done();
    };
    anim.onfinish = go;
    setTimeout(go, 320);
  }

  function start() {
    inject();
    var obs = new MutationObserver(function () { inject(); });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();

/* Garante que o fim de qualquer área rolável não fique escondido atrás da barra inferior. */
(function () {
  "use strict";
  if (window.__appBottomClearInstalled) return;
  window.__appBottomClearInstalled = true;

  var CLASS = "bd-bottom-clear";
  var STYLE_ID = "bd-bottom-clear-style";

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent =
      "." + CLASS + "{padding-bottom:calc(88px + env(safe-area-inset-bottom, 0px)) !important}";
    document.head.appendChild(st);
  }

  function findExtentElement(container) {
    var maxBottom = 0;
    var deepest = null;
    container.querySelectorAll("*").forEach(function (el) {
      if (el.closest("nav")) return;
      var r = el.getBoundingClientRect();
      if (r.height <= 0) return;
      var bottom = r.bottom + container.scrollTop;
      if (bottom > maxBottom) {
        maxBottom = bottom;
        deepest = el;
      }
    });
    if (!deepest) return null;
    var el = deepest;
    while (el.parentElement && el.parentElement !== container) {
      var pr = el.parentElement.getBoundingClientRect();
      if (pr.bottom + container.scrollTop < maxBottom - 2) break;
      el = el.parentElement;
    }
    return el;
  }

  function applyTo(container) {
    if (container.scrollHeight <= container.clientHeight + 40) return;
    if (container.clientHeight < 240) return;
    var el = findExtentElement(container);
    if (!el || el === container) return;
    if (el.classList.contains(CLASS)) return;
    el.classList.add(CLASS);
  }

  function collectScrollables() {
    var out = [];
    var seen = new Set();
    function add(el) {
      if (!el || seen.has(el)) return;
      seen.add(el);
      var cs = getComputedStyle(el);
      if (!/(auto|scroll)/.test(cs.overflowY)) return;
      if (el.scrollHeight <= el.clientHeight + 40) return;
      if (el.clientHeight < 240) return;
      out.push(el);
    }
    add(document.querySelector('main[class*="mainWrapper"]') || document.querySelector("main"));
    document.querySelectorAll('[role="dialog"], [data-vaul-drawer]').forEach(add);
    // páginas com rolagem interna em outros containers
    var count = 0;
    document.querySelectorAll("div, section, article, aside").forEach(function (el) {
      if (count > 3000) return;
      count++;
      if (el.closest("nav")) return;
      if (el.scrollHeight > el.clientHeight + 40 && el.clientHeight >= 240) add(el);
    });
    return out;
  }

  function apply() {
    if (!window.matchMedia("(max-width: 899px)").matches) return;
    if (!document.querySelector("nav")) return;
    injectStyle();
    collectScrollables().forEach(applyTo);
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      apply();
    }, 350);
  }

  function start() {
    apply();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

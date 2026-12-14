/* Adiciona o card de Bingo na home, ao lado do Cassino.
   Clona o card existente para herdar o estilo do app. */
(function () {
  "use strict";

  function findCasinoCard() {
    var as = document.querySelectorAll('a[href="/cassino"]');
    for (var i = 0; i < as.length; i++) {
      if (as[i].querySelector("img")) return as[i];
    }
    return null;
  }

  function insert() {
    if (document.querySelector("[data-bd-bingo]")) return;
    var casino = findCasinoCard();
    if (!casino) return;
    var wrapper = casino.parentElement;
    if (!wrapper || !wrapper.parentElement) return;

    var clone = wrapper.cloneNode(true);
    clone.setAttribute("data-bd-bingo", "1");
    var link = clone.querySelector("a[href]");
    if (!link) return;
    link.setAttribute("href", "/cassino/categorias/bingo");
    link.setAttribute("aria-label", "Ir para Bingo");
    var img = link.querySelector("img");
    if (img) {
      img.setAttribute("alt", "Bingo");
      img.setAttribute("src", "/assets/brand/bingo-card.jpg");
      img.removeAttribute("srcset");
    }
    wrapper.parentElement.insertBefore(clone, wrapper.nextSibling);
  }

  insert();
  new MutationObserver(insert).observe(document.body, { childList: true, subtree: true });
})();

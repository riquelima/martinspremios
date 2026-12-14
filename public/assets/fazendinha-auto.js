/* Fazendinha: entra direto na lista de rifas. Se a tela pedir a data,
   seleciona automaticamente "Hoje" (ou a única data disponível). */
(function () {
  "use strict";
  if (!/^\/loterias\/fazendinha/.test(location.pathname)) return;
  var clicked = false;

  function isRaffleList() {
    var t = document.body.innerText || "";
    return /Sorteio|Rifa|Prêmio/i.test(t) && !/^\s*Data/.test(t.trim());
  }

  function tick() {
    if (clicked) return;
    if (isRaffleList()) {
      clicked = true;
      return;
    }
    var btns = Array.from(document.querySelectorAll("button"));
    var chips = btns.filter(function (b) {
      var t = (b.innerText || "").trim();
      return /^(Hoje|Amanhã|Segunda|Terça|Quarta|Quinta|Sexta|Sábado|Domingo)/.test(t);
    });
    var hoje = chips.find(function (b) { return /Hoje/.test(b.innerText || ""); });
    var alvo = hoje || (chips.length === 1 ? chips[0] : null);
    if (alvo) {
      alvo.click();
      clicked = true;
    }
  }

  setInterval(tick, 1200);
})();

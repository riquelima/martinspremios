/* Jogo do Bicho (Popular): se a tela mostrar "Não há extrações disponíveis"
   antes dos dados chegarem, recarrega uma vez - o cache já vem quente e a
   aposta abre normalmente. Mesmo comportamento de sair e entrar de novo. */
(function () {
  "use strict";
  if (!/^\/loterias\/popular/.test(location.pathname)) return;
  var KEY = "bd_pop_retry";
  if (sessionStorage.getItem(KEY)) return; // uma tentativa por sessão

  var visivelDesde = 0;
  function mostraVazio() {
    return /Não h[áa] extra[cç][õo]es dispon[ií]veis/i.test(document.body.innerText || "");
  }

  async function tick() {
    if (!mostraVazio()) {
      visivelDesde = 0;
      return;
    }
    if (!visivelDesde) {
      visivelDesde = Date.now();
      return;
    }
    if (Date.now() - visivelDesde < 2500) return; // espera confirmar que travou
    sessionStorage.setItem(KEY, "1");
    try {
      var r = await fetch("/api/gateway/lotteries/popular/extractions/list", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      var d = r.ok ? await r.json() : null;
      var by = (d && d.extractionsByDate) || {};
      var temDados = Object.keys(by).some(function (k) { return (by[k] || []).length > 0; });
      if (!temDados) return; // sem extrações de verdade: não recarrega
    } catch (e) {
      return;
    }
    location.reload();
  }

  setInterval(tick, 1200);
})();

/* Grupo oficial no WhatsApp: QR code e URL no menu Convidar e na Rede de amigos. */
(function () {
  "use strict";
  var GROUP_URL = "https://chat.whatsapp.com/D53DI7mhuV86z6zuo4Ninq";
  var QR_SRC = "/assets/invite/whatsapp-group.png";

  function injectStyles() {
    if (document.getElementById("bd-wa-styles")) return;
    var st = document.createElement("style");
    st.id = "bd-wa-styles";
    st.textContent =
      ".bd-wa-card{margin:16px;background:#fff;border:1px solid #e5e5e5;border-radius:16px;padding:18px;text-align:center;box-shadow:0 6px 20px rgba(21,87,192,.06)}" +
      ".bd-wa-card h3{margin:0 0 4px;font-size:16px;color:#333}" +
      ".bd-wa-card p{margin:0 0 12px;font-size:13px;color:#808080;line-height:1.4}" +
      ".bd-wa-card img{width:170px;height:170px;border-radius:12px;border:1px solid #f2f2f2;background:#fff}" +
      ".bd-wa-url{display:block;margin:12px 0;font-size:12px;color:#2b7fff;word-break:break-all;text-decoration:none}" +
      ".bd-wa-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:12px 16px;border-radius:12px;background:#2b7fff;color:#fff;font-weight:700;font-size:14px;text-decoration:none;border:none;cursor:pointer}" +
      ".bd-wa-btn:active{background:#1447e6}" +
      ".bd-wa-note{font-size:11px;color:#b3b3b3;margin-top:8px}";
    document.head.appendChild(st);
  }

  function buildCard() {
    var card = document.createElement("div");
    card.className = "bd-wa-card";
    card.setAttribute("data-bd-wa", "page");
    card.innerHTML =
      "<h3>Grupo oficial no WhatsApp</h3>" +
      "<p>Acompanhe promoções, resultados e avisos no grupo da Banca Diamante.</p>" +
      '<img alt="QR code do grupo no WhatsApp" src="' + QR_SRC + '" />' +
      '<a class="bd-wa-url" href="' + GROUP_URL + '" target="_blank" rel="noopener">' + GROUP_URL + "</a>" +
      '<a class="bd-wa-btn" href="' + GROUP_URL + '" target="_blank" rel="noopener">Entrar no grupo</a>' +
      '<div class="bd-wa-note">Ou escaneie o QR com a câmera do celular.</div>';
    return card;
  }

  function injectOnFriendsPage() {
    if (!/^\/amigos\/?$/.test(location.pathname)) return;
    if (document.querySelector('[data-bd-wa="page"]')) return;
    var content = document.querySelector('[class*="PageContainer"][class*="pageContent"]') || document.querySelector("main");
    if (!content) return;
    var first = content.firstElementChild;
    var card = buildCard();
    if (first) content.insertBefore(card, first.nextSibling);
    else content.appendChild(card);
  }

  function isInviteDrawer(node) {
    return !!node && !!node.closest && !!node.closest('[class*="InviteQrDrawer"]');
  }

  function syncDrawer(drawer) {
    if (!drawer) return;
    var linkText = drawer.querySelector('[class*="linkText"]');
    if (linkText && linkText.textContent !== GROUP_URL) linkText.textContent = GROUP_URL;

    var title = drawer.querySelector('[class*="title"]');
    if (title && title.textContent !== "Escaneie o QR do grupo") title.textContent = "Escaneie o QR do grupo";
    var subtitle = drawer.querySelector('[class*="subtitle"]');
    var SUB = "Entre no grupo oficial da Banca Diamante no WhatsApp";
    if (subtitle && subtitle.textContent !== SUB) subtitle.textContent = SUB;

    var canvas = drawer.querySelector("canvas");
    if (canvas) {
      var img = document.createElement("img");
      img.src = QR_SRC;
      img.alt = "QR code do grupo no WhatsApp";
      img.style.width = "180px";
      img.style.height = "180px";
      img.style.borderRadius = "10px";
      img.style.background = "#fff";
      canvas.replaceWith(img);
    }
  }

  /* Intercepta no nível do documento, então continua valendo após re-render do React. */
  function installGlobalHandlers() {
    if (window.__bdWaHandlers) return;
    window.__bdWaHandlers = true;

    document.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      var copyBtn = t.closest('[aria-label="Copiar link de convite"]');
      if (copyBtn && isInviteDrawer(copyBtn)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(GROUP_URL).catch(function () {});
        }
        return;
      }

      var action = t.closest('[class*="actionCard"]');
      if (!action || !isInviteDrawer(action)) return;
      var label = (action.textContent || "").trim().toLowerCase();
      if (label.indexOf("whatsapp") !== -1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.open(GROUP_URL, "_blank", "noopener");
      } else if (label.indexOf("compartilhar") !== -1) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (navigator.share) {
          navigator.share({ title: "Banca Diamante", text: "Entre no grupo oficial:", url: GROUP_URL }).catch(function () {});
        } else {
          window.open(GROUP_URL, "_blank", "noopener");
        }
      }
    }, true);
  }

  function scan() {
    injectStyles();
    injectOnFriendsPage();
    document.querySelectorAll('[data-vaul-drawer][data-state="open"]').forEach(function (d) {
      if (d.querySelector('[class*="InviteQrDrawer"]')) syncDrawer(d);
    });
  }

  function start() {
    installGlobalHandlers();
    scan();
    new MutationObserver(function () { scan(); }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

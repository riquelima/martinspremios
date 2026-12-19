/* Limpeza única do cache persistido de consultas (TanStack) quando ele
   contém dados antigos (catálogo do cassino). Apaga apenas o registro que
   contém "casinoCatalog" no keyval-store e recarrega uma vez para buscar
   tudo fresco. Não mexe no login (GeneralDB/Redux ficam intactos). */
(function () {
  "use strict";
  var MARK = "bd-cache-bust-v1";
  try {
    if (localStorage.getItem(MARK) === "1") return;
  } catch (e) {
    return;
  }
  if (!window.indexedDB) return;
  var req;
  try {
    req = indexedDB.open("keyval-store");
  } catch (e) {
    return;
  }
  req.onsuccess = function () {
    var db = req.result;
    try {
      if (!db.objectStoreNames.contains("keyval")) {
        db.close();
        return;
      }
      var tx = db.transaction("keyval", "readwrite");
      var store = tx.objectStore("keyval");
      var apagou = false;
      var cursorReq = store.openCursor();
      cursorReq.onsuccess = function (ev) {
        var cursor = ev.target.result;
        if (!cursor) return;
        try {
          var txt = typeof cursor.value === "string" ? cursor.value : JSON.stringify(cursor.value || "");
          if (txt.indexOf("casinoCatalog") !== -1) {
            cursor.delete();
            apagou = true;
          }
        } catch (e) {}
        cursor.continue();
      };
      tx.oncomplete = function () {
        try {
          db.close();
        } catch (e) {}
        try {
          localStorage.setItem(MARK, "1");
        } catch (e) {}
        if (apagou) {
          setTimeout(function () {
            location.reload();
          }, 50);
        }
      };
      tx.onerror = function () {
        try {
          db.close();
        } catch (e) {}
      };
    } catch (e) {
      try {
        db.close();
      } catch (e2) {}
    }
  };
  req.onerror = function () {};
})();

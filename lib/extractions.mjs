// Monta a grade de extrações de hoje a partir do catálogo capturado.
// O catálogo tem dias parciais (capturados no meio do dia); usamos o dia mais
// completo como grade e recalculamos a data e o horário de bloqueio para hoje.

export function buildTodayExtractions(extractionsByDate, today, { categories = null, keepFederal = false } = {}) {
  const byDate = extractionsByDate && typeof extractionsByDate === "object" ? extractionsByDate : {};
  const days = Object.keys(byDate).sort();
  if (!days.length) return {};
  const full = days.reduce((a, b) => ((byDate[b] || []).length > (byDate[a] || []).length ? b : a));
  const wanted = (categories || []).map((c) => String(c).toUpperCase());
  const list = (byDate[full] || [])
    .filter((x) => {
      if (!wanted.length) return true;
      if (keepFederal && x.isFederal) return true;
      const cat = String(x.categoryName || "").toUpperCase();
      return wanted.some((c) => cat.includes(c));
    })
    .map((x) => {
      const item = { ...x, date: today };
      const bt = /^(\d{2}):(\d{2})/.exec(String(x.blockingTime || ""));
      if (bt) {
        // horário de Brasília (UTC-3, sem horário de verão)
        item.blockingDateTime = new Date(`${today}T${bt[1]}:${bt[2]}:00-03:00`).toISOString();
      }
      if (x.id != null) item.uniqueId = Buffer.from(`${today}.${x.id}`).toString("base64");
      return item;
    })
    .sort((a, b) => String(a.visualTime || "").localeCompare(String(b.visualTime || "")));
  return { [today]: list };
}

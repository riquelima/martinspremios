// Monta a grade de extrações a partir do catálogo capturado.
// O catálogo tem dias parciais (capturados no meio do dia); usamos o dia mais
// completo como grade e recalculamos a data e o horário de bloqueio.

function isoDay(baseIso, offsetDays) {
  const base = Date.parse(`${baseIso}T12:00:00Z`);
  return new Date(base + offsetDays * 86400000).toISOString().slice(0, 10);
}

export function buildExtractions(extractionsByDate, today, { days = 1, categories = null, keepFederal = false } = {}) {
  const byDate = extractionsByDate && typeof extractionsByDate === "object" ? extractionsByDate : {};
  const keys = Object.keys(byDate).sort();
  if (!keys.length) return {};
  const full = keys.reduce((a, b) => ((byDate[b] || []).length > (byDate[a] || []).length ? b : a));
  const wanted = (categories || []).map((c) => String(c).toUpperCase());
  const base = (byDate[full] || [])
    .filter((x) => {
      if (!wanted.length) return true;
      if (keepFederal && x.isFederal) return true;
      const cat = String(x.categoryName || "").toUpperCase();
      return wanted.some((c) => cat.includes(c));
    })
    .sort((a, b) => String(a.visualTime || "").localeCompare(String(b.visualTime || "")));

  const out = {};
  for (let i = 0; i < Math.max(1, days); i++) {
    const date = isoDay(today, i);
    out[date] = base.map((x) => {
      const item = { ...x, date };
      const bt = /^(\d{2}):(\d{2})/.exec(String(x.blockingTime || ""));
      if (bt) {
        // horário de Brasília (UTC-3, sem horário de verão)
        item.blockingDateTime = new Date(`${date}T${bt[1]}:${bt[2]}:00-03:00`).toISOString();
      }
      if (x.id != null) item.uniqueId = Buffer.from(`${date}.${x.id}`).toString("base64");
      return item;
    });
  }
  return out;
}

// Compatibilidade: apenas hoje.
export function buildTodayExtractions(extractionsByDate, today, opts = {}) {
  return buildExtractions(extractionsByDate, today, { ...opts, days: 1 });
}

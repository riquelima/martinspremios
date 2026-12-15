// Regras de premiação do Jogo do Bicho ajustáveis pelo administrador.
// O catálogo base vem de lib/catalog-seed.json; os ajustes ficam em mp_settings
// (chave "bicho_payouts") e são aplicados por cima do catálogo.

// overrides: { "<gameId>": { multiplier?: number, prizes?: { "<faixa>": number } } }
export function mergePayouts(games, overrides) {
  const ov = overrides && typeof overrides === "object" ? overrides : {};
  return (Array.isArray(games) ? games : []).map((g) => {
    const o = ov[String(g.gameId)];
    if (!o) return g;
    const mult = Number(o.multiplier);
    const bandOverrides = o.prizes && typeof o.prizes === "object" ? o.prizes : {};
    const prizes = (Array.isArray(g.prizes) ? g.prizes : []).map((p) => {
      const m = Number(bandOverrides[p.value]);
      return Number.isFinite(m) && m > 0 ? { ...p, multiplier: m } : p;
    });
    return {
      ...g,
      multiplier: Number.isFinite(mult) && mult > 0 ? mult : g.multiplier,
      prizes,
    };
  });
}

// Normaliza o que o admin enviou para salvar: só valores positivos e finitos.
export function sanitizeOverride({ multiplier, prizes } = {}) {
  const out = {};
  const m = Number(multiplier);
  if (Number.isFinite(m) && m > 0) out.multiplier = m;
  const p = {};
  for (const [k, v] of Object.entries(prizes || {})) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) p[String(k)] = n;
  }
  if (Object.keys(p).length) out.prizes = p;
  return out;
}

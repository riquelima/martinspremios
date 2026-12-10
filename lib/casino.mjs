// Integração com o Aggregator de cassino (Syssoft): conversões e configuração.

// Chave do cabeçalho X-Api-Key que o Aggregator envia nas chamadas à nossa wallet.
// Configure CASINO_WALLET_KEY no ambiente e use o mesmo valor no painel do operador.
export const CASINO_WALLET_KEY =
  process.env.CASINO_WALLET_KEY || "f05db4d67d730a8f17ee821b712fec1da61490c31eb49fb6";

// URL base do Aggregator e secret do cliente (UUID). Preenchidos quando a Syssoft enviar.
export const SYS_BASE_URL = process.env.SYS_BASE_URL || "";
export const SYS_SECRET = process.env.SYS_SECRET || "";

// O Aggregator trabalha em unidades da moeda (10.5 = R$ 10,50); nossa wallet em centavos.
export function toCents(amount) {
  const n = Number(amount);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export function toUnits(cents) {
  return Math.round(Number(cents || 0)) / 100;
}

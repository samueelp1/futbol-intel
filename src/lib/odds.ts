// Matemática de cuotas: probabilidad implícita, eliminación de margen y valor esperado.

/** Probabilidad implícita = 1 / cuota decimal */
export const impliedProb = (odds: number) => (odds > 1 ? 1 / odds : 1);

/** Valor esperado por unidad apostada = p × cuota − 1 */
export const expectedValue = (p: number, odds: number) => p * odds - 1;

/** Margen (overround) del conjunto de cuotas de un mercado exhaustivo. */
export const overround = (odds: number[]) => odds.reduce((s, o) => s + 1 / o, 0) - 1;

/** Método proporcional: divide cada implícita por la suma. */
export function fairProportional(odds: number[]): number[] {
  const inv = odds.map((o) => 1 / o);
  const s = inv.reduce((a, b) => a + b, 0);
  return inv.map((x) => x / s);
}

/**
 * Método de potencia: busca k tal que Σ (1/o)^k = 1. Reparte más margen en los
 * resultados poco probables (corrige parcialmente el sesgo favorito–longshot).
 */
export function fairPower(odds: number[]): number[] {
  const inv = odds.map((o) => 1 / o);
  const f = (k: number) => inv.reduce((s, x) => s + Math.pow(x, k), 0) - 1;
  let lo = 0.5;
  let hi = 3;
  if (f(1) <= 0) return fairProportional(odds);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  const k = (lo + hi) / 2;
  const p = inv.map((x) => Math.pow(x, k));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

/** Cuota justa (sin margen) a partir de una probabilidad. */
export const fairOdds = (p: number) => (p > 0 ? 1 / p : Infinity);

export const fmtOdds = (o?: number) => (o && isFinite(o) ? o.toFixed(2) : '—');
export const fmtPct = (p?: number, d = 1) => (p === undefined || !isFinite(p) ? '—' : `${(p * 100).toFixed(d)}%`);
export const fmtSignedPct = (p?: number, d = 1) =>
  p === undefined || !isFinite(p) ? '—' : `${p >= 0 ? '+' : ''}${(p * 100).toFixed(d)}%`;

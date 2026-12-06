// Métricas del histórico: aciertos, beneficio, ROI, yield, CLV y calibración.
import type { HistoryEntry } from '../types';

export interface Perf {
  n: number;
  settled: number;
  won: number;
  lost: number;
  void: number;
  staked: number;
  profit: number;
  yield: number;
  hitRate: number;
  avgOdds: number;
  avgEstimated: number;
  clv?: number;
}

export function profitOf(e: HistoryEntry): number {
  if (e.result === 'ganada') return e.stake * ((e.settledOdds ?? e.totalOdds) - 1);
  if (e.result === 'perdida') return -e.stake;
  return 0;
}

export function perf(entries: HistoryEntry[]): Perf {
  const settled = entries.filter((e) => e.result !== 'pendiente');
  const won = settled.filter((e) => e.result === 'ganada').length;
  const lost = settled.filter((e) => e.result === 'perdida').length;
  const voids = settled.filter((e) => e.result === 'nula').length;
  const staked = settled.filter((e) => e.result !== 'nula').reduce((s, e) => s + e.stake, 0);
  const profit = settled.reduce((s, e) => s + profitOf(e), 0);
  const withClv = entries.filter((e) => e.closingOdds && e.closingOdds > 1);
  return {
    n: entries.length, settled: settled.length, won, lost, void: voids, staked, profit,
    yield: staked ? profit / staked : 0,
    hitRate: won + lost ? won / (won + lost) : 0,
    avgOdds: entries.length ? entries.reduce((s, e) => s + e.totalOdds, 0) / entries.length : 0,
    avgEstimated: entries.length ? entries.reduce((s, e) => s + e.jointProb, 0) / entries.length : 0,
    // CLV: cuánto mejor fue nuestra cuota que la de cierre (positivo = batimos al mercado)
    clv: withClv.length ? withClv.reduce((s, e) => s + (e.totalOdds / (e.closingOdds as number) - 1), 0) / withClv.length : undefined,
  };
}

export function groupPerf(entries: HistoryEntry[], key: (e: HistoryEntry) => string): { key: string; perf: Perf }[] {
  const m = new Map<string, HistoryEntry[]>();
  for (const e of entries) m.set(key(e), [...(m.get(key(e)) ?? []), e]);
  return [...m.entries()].map(([k, v]) => ({ key: k, perf: perf(v) })).sort((a, b) => b.perf.n - a.perf.n);
}

export interface CalibrationBin {
  bin: string;
  lo: number;
  hi: number;
  n: number;
  predicted: number;
  observed: number;
}

/** Calibración: agrupa predicciones liquidadas por probabilidad estimada y compara con la frecuencia observada. */
export function calibration(entries: HistoryEntry[], bins = 10): { bins: CalibrationBin[]; brier?: number; logLoss?: number; n: number } {
  const s = entries.filter((e) => e.result === 'ganada' || e.result === 'perdida');
  const out: CalibrationBin[] = [];
  for (let i = 0; i < bins; i++) {
    const lo = i / bins, hi = (i + 1) / bins;
    const inBin = s.filter((e) => e.jointProb >= lo && (e.jointProb < hi || (i === bins - 1 && e.jointProb <= hi)));
    out.push({
      bin: `${Math.round(lo * 100)}–${Math.round(hi * 100)} %`, lo, hi, n: inBin.length,
      predicted: inBin.length ? inBin.reduce((a, e) => a + e.jointProb, 0) / inBin.length : (lo + hi) / 2,
      observed: inBin.length ? inBin.filter((e) => e.result === 'ganada').length / inBin.length : NaN,
    });
  }
  if (!s.length) return { bins: out, n: 0 };
  const brier = s.reduce((a, e) => a + (e.jointProb - (e.result === 'ganada' ? 1 : 0)) ** 2, 0) / s.length;
  const logLoss = -s.reduce((a, e) => {
    const p = Math.min(0.999, Math.max(0.001, e.jointProb));
    return a + (e.result === 'ganada' ? Math.log(p) : Math.log(1 - p));
  }, 0) / s.length;
  return { bins: out, brier, logLoss, n: s.length };
}

export function cumulativeProfit(entries: HistoryEntry[]): { i: number; date: string; profit: number }[] {
  let acc = 0;
  return entries
    .filter((e) => e.result !== 'pendiente')
    .sort((a, b) => (a.settledAt ?? a.createdAt).localeCompare(b.settledAt ?? b.createdAt))
    .map((e, i) => {
      acc += profitOf(e);
      return { i: i + 1, date: (e.settledAt ?? e.createdAt).slice(0, 10), profit: +acc.toFixed(2) };
    });
}

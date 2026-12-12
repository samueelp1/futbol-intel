// Utilidades del histórico compartidas por el servidor (registro/liquidación automáticos) y la interfaz.
import type { BetResult, Dataset, Fixture, HistoryEntry, HistoryLeg, Player } from '../types';
import type { Analysis, EvaluatedSelection } from './evaluate';
import { settleSelection } from './model';

/** Momento del análisis: alineaciones (XI confirmados), previa (< 48 h) o inicial. */
export function phaseOf(fx: Fixture, now = Date.now()): HistoryEntry['phase'] {
  if (fx.lineups?.home.status === 'confirmada' && fx.lineups.away.status === 'confirmada') return 'alineaciones';
  return new Date(fx.kickoff).getTime() - now < 48 * 3600e3 ? 'previa' : 'inicial';
}

export function legFromSelection(s: EvaluatedSelection): HistoryLeg {
  return {
    fixtureId: s.fixtureId, fixtureLabel: s.fixtureLabel, kickoff: s.kickoff, competition: s.competition, selectionId: s.id, group: s.group,
    marketLabel: s.market, selectionLabel: s.label, odds: s.odds ?? 0, bookmaker: s.oddsEstimated ? undefined : s.bookmaker, ...(s.oddsEstimated ? { estOdds: true } : {}), estimatedProb: s.estimated, modelProb: s.prob, fairProb: s.fair, ev: s.ev ?? 0, confidence: s.confidence,
  };
}

/** Value bets (recomendadas y descartadas) de partidos aún no empezados, una entrada por selección y fase. */
export function valueEntries(ds: Dataset, an: Analysis, now = Date.now()): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const s of an.selections) {
    if (!s.isValue || !s.odds || new Date(s.kickoff).getTime() <= now) continue;
    const fx = ds.fixtures.find((f) => f.id === s.fixtureId);
    if (!fx) continue;
    const phase = phaseOf(fx, now);
    const key = `${s.fixtureId}|${s.id}|${phase}`;
    out.push({
      id: key, key, createdAt: new Date(now).toISOString(), phase, kind: 'simple', status: s.recommended ? 'recomendada' : 'descartada',
      discardReason: s.discardReason, legs: [legFromSelection(s)], totalOdds: s.odds, jointProb: s.estimated, stake: 1, demo: false, result: 'pendiente',
    });
  }
  return out;
}

/** Resultado de una pata con el marcador final (undefined si el partido no ha terminado o no se puede liquidar sola). */
export function legResult(l: HistoryLeg, fixtures: Fixture[], players: Player[] = []): Exclude<BetResult, 'pendiente'> | undefined {
  const fx = fixtures.find((f) => f.id === l.fixtureId);
  if (fx?.status !== 'finalizado' || !fx.score) return undefined;
  const pm = /^(PG|PA|PC|PSOT2?|PSH[123]):(.+)$/.exec(l.selectionId);
  if (pm) return settlePlayer(pm[1], pm[2], fx, players);
  return settleSelection(l.selectionId, fx.score.home, fx.score.away, fx.corners, fx);
}

/** Cuota que se cobra: en una combinada ganada con patas nulas, estas cuentan como cuota 1 (como en las casas). */
export function payoutOdds(e: HistoryEntry, legResults: (BetResult | undefined)[]): number {
  if (e.kind !== 'combinada' || !legResults.includes('nula')) return e.totalOdds;
  return +e.legs.reduce((a, l, i) => a * (legResults[i] === 'nula' ? 1 : l.odds), 1).toFixed(2);
}

/**
 * Resultado de una entrada pendiente a partir de los marcadores finales. Devuelve undefined si aún no se puede
 * liquidar (partido sin terminar o mercado sin liquidación automática). Combinadas: perdida en cuanto falla una
 * pata; con patas nulas y el resto acertadas, ganada (se cobra sin las nulas); todas nulas, nula.
 */
export function autoResult(e: HistoryEntry, fixtures: Fixture[], players: Player[] = []): Exclude<BetResult, 'pendiente'> | undefined {
  if (e.result !== 'pendiente' || e.demo || !e.legs.length) return undefined;
  const results = e.legs.map((l) => legResult(l, fixtures, players));
  if (results.includes('perdida')) return 'perdida';
  if (results.some((r) => r === undefined)) return undefined;
  if (results.every((r) => r === 'nula')) return 'nula';
  if (results.every((r) => r === 'ganada')) return 'ganada';
  return e.kind === 'simple' ? 'nula' : 'ganada';
}

/** Umbral de cada mercado de jugador: [posición en el registro, mínimo] (goles 5, tiros 8, tiros a puerta 9). */
const PLAYER_LINE: Record<string, [number, number]> = { PG: [5, 1], PA: [6, 1], PC: [7, 1], PSOT: [9, 1], PSOT2: [9, 2], PSH1: [8, 1], PSH2: [8, 2], PSH3: [8, 3] };

/**
 * Mercados de jugador: se liquidan con el registro partido a partido. Si el registro de su equipo ya incluye el
 * partido y el jugador no aparece (no jugó), la apuesta es nula. Si aún no está el partido en el registro, queda
 * pendiente. Los tiros solo se liquidan solos en LaLiga y Serie A (en la Premier la fuente da totales de temporada).
 */
function settlePlayer(kind: string, playerId: string, fx: Fixture, players: Player[]): Exclude<BetResult, 'pendiente'> | undefined {
  const p = players.find((x) => x.id === playerId);
  const line = PLAYER_LINE[kind];
  if (!p || !line) return undefined;
  const opp = p.teamId === fx.homeId ? fx.awayId : p.teamId === fx.awayId ? fx.homeId : undefined;
  if (!opp) return undefined;
  const same = (l: NonNullable<Player['logs']>[number]) => l[1] === opp && Math.abs(new Date(l[0]).getTime() - new Date(fx.kickoff).getTime()) < 36 * 3600e3;
  const log = p.logs?.find(same);
  if (log) {
    const v = log[line[0]] as number | undefined;
    if (v === undefined) return undefined;
    return v >= line[1] ? 'ganada' : 'perdida';
  }
  // ¿El registro ya cubre ese partido (algún compañero lo tiene)? Entonces el jugador no jugó: nula
  const covered = players.some((x) => x.teamId === p.teamId && x.logs?.some(same));
  return covered ? 'nula' : undefined;
}

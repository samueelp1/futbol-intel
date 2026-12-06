// Cartera diaria: cada día se eligen UNA apuesta simple y UNA combinada por cada cuota objetivo (≈2, 5, 10, 20, 40),
// con 10 € ficticios cada una. Se eligen una sola vez al día y no se cambian: así el seguimiento es honesto.
import type { Dataset, HistoryEntry } from '../types';
import { buildCombo, COMBO_DEFS, isSecondaryLeg, localDay, sensibleForCombos } from './combos';
import { CONF_ORDER, type Analysis, type EvaluatedSelection } from './evaluate';
import { legFromSelection, phaseOf } from './historyUtil';
import { settleSelection } from './model';

/** Apuesta ficticia por cada jugada (€). */
export const DAILY_STAKE = 10;
/** Hora local a partir de la cual se eligen las apuestas del día (si el servidor está encendido). */
export const DAILY_LOCK_HOUR = 9;
export const DAILY_SLOTS: { key: string; label: string }[] = [
  { key: 'simple', label: 'Simple del día' },
  ...COMBO_DEFS.map((d) => ({ key: d.key, label: `Combinada cuota ≈${d.target}` })),
];
export const slotLabel = (k: string) => DAILY_SLOTS.find((s) => s.key === k)?.label ?? k;

/** Solo mercados que se liquidan solos con el marcador final (sin jugadores: sus estadísticas llegan tarde o no llegan). */
const settleable = (s: EvaluatedSelection) => s.group !== 'jugadores' && settleSelection(s.id, 1, 0) !== undefined;

/** Selecciones del día que aún no han empezado, con cuota y liquidables automáticamente. */
export function dailyPool(an: Analysis, day: string, now = Date.now()): EvaluatedSelection[] {
  return an.selections.filter((s) => s.odds && localDay(s.kickoff) === day && new Date(s.kickoff).getTime() > now && settleable(s));
}

/**
 * La simple «con más sentido» del día:
 *  1) Una value bet recomendada de una liga principal, confianza Alta o Media, cuota 1,40–4 y al menos un 40 % de
 *     probabilidad. Se ordena por confianza y después por valor esperado × probabilidad (valor sin irse a sorpresas).
 *  2) Si no hay ninguna: el favorito más razonable (mismas reglas que la combinada «con sentido»), cuota ≥ 1,30,
 *     eligiendo el que mejor paga respecto a su probabilidad.
 */
export function pickSingle(pool: EvaluatedSelection[]): { sel: EvaluatedSelection; note: string } | { reason: string } {
  const value = pool.filter((s) => s.isValue && s.recommended && !isSecondaryLeg(s) && (s.confidence === 'Alta' || s.confidence === 'Media')
    && (s.odds as number) >= 1.4 && (s.odds as number) <= 4 && s.estimated >= 0.4);
  if (value.length) {
    const score = (s: EvaluatedSelection) => CONF_ORDER.indexOf(s.confidence) * 10 + (s.ev ?? 0) * s.estimated;
    const sel = [...value].sort((a, b) => score(b) - score(a))[0];
    return { sel, note: `Value bet recomendada (confianza ${sel.confidence.toLowerCase()}, VE ${((sel.ev ?? 0) * 100).toFixed(1)} %): la mejor de ${value.length} candidata(s) del día.` };
  }
  const fav = pool.filter((s) => sensibleForCombos(s) && (s.odds as number) >= 1.3 && !isSecondaryLeg(s));
  if (fav.length) {
    const sel = [...fav].sort((a, b) => b.estimated * (b.odds as number) - a.estimated * (a.odds as number))[0];
    return { sel, note: 'Sin value bets claras hoy: favorito «con sentido» (modelo y mercado coinciden), el que mejor paga para su probabilidad.' };
  }
  return { reason: pool.length ? 'Ninguna selección del día cumple las reglas (ni value bet ni favorito claro).' : 'No hay partidos con cuota pendientes de empezar este día.' };
}

/** Apuestas de la cartera para un día (las que se puedan formar) y el motivo de cada hueco vacío. */
export function dailyPicks(ds: Dataset, an: Analysis, day: string, now = Date.now()): { entries: HistoryEntry[]; missing: Record<string, string> } {
  const pool = dailyPool(an, day, now);
  const entries: HistoryEntry[] = [];
  const missing: Record<string, string> = {};
  const createdAt = new Date(now).toISOString();
  const phaseOfLegs = (sels: EvaluatedSelection[]) => sels.map((s) => ds.fixtures.find((f) => f.id === s.fixtureId)).filter((f) => !!f).map((f) => phaseOf(f!, now)).sort()[0] ?? 'inicial';
  const base = (slot: string) => ({ id: `daily|${day}|${slot}`, key: `daily|${day}|${slot}`, createdAt, status: 'recomendada' as const, stake: DAILY_STAKE, demo: false, result: 'pendiente' as const });

  const single = pickSingle(pool);
  if ('sel' in single) {
    const s = single.sel;
    entries.push({ ...base('simple'), phase: phaseOfLegs([s]), kind: 'simple', legs: [legFromSelection(s)], totalOdds: s.odds as number, jointProb: s.estimated, daily: { day, slot: 'simple', note: single.note } });
  } else missing.simple = single.reason;

  for (const def of COMBO_DEFS) {
    const c = buildCombo(pool, def, 'probabilidad', 0, now, day);
    if (c.noProposalReason || !c.legs.length) { missing[def.key] = c.noProposalReason ?? 'Sin propuesta.'; continue; }
    const note = c.tier === 'sensata' ? 'Combinada «con sentido»: favoritos razonables (ninguna combinación superaba hoy todos los filtros de valor).' : 'Combinada de mayor probabilidad que supera todos los filtros de calidad.';
    entries.push({
      ...base(def.key), phase: phaseOfLegs(c.legs), kind: 'combinada', comboType: c.tier === 'sensata' ? `${def.label} (con sentido)` : def.label, comboMode: 'probabilidad',
      legs: c.legs.map(legFromSelection), totalOdds: +c.totalOdds.toFixed(2), jointProb: c.jointProb, daily: { day, slot: def.key, note },
    });
  }
  return { entries, missing };
}

// Cartera diaria: cada día se eligen UNA apuesta simple (20 €, cuota 1,50–1,90, la más segura) y UNA combinada por
// cada cuota objetivo (≈2, 5, 10, 20, 40; 5 € cada una), con dinero ficticio. Se eligen una sola vez al día y no se
// cambian: así el seguimiento es honesto.
import type { Dataset, HistoryEntry } from '../types';
import { buildCombo, COMBO_DEFS, isSecondaryLeg, localDay } from './combos';
import type { Analysis, EvaluatedSelection } from './evaluate';
import { legFromSelection, phaseOf } from './historyUtil';
import { settleSelection } from './model';

/** Apuesta ficticia (€): la simple del día y cada combinada. */
export const DAILY_STAKE_SIMPLE = 20;
export const DAILY_STAKE_COMBO = 5;
/** Rango de cuota de la simple del día. */
export const SIMPLE_ODDS: [number, number] = [1.5, 1.9];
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

const checkFails = (s: EvaluatedSelection, id: number) => s.checks.find((c) => c.id === id)?.pass === false;

/**
 * La simple del día: cuota entre 1,50 y 1,90, lógica y lo más segura posible.
 *  - Liga principal, mercado que se liquida solo y lesiones comprobadas.
 *  - El mercado la ve favorita (≥ 50 % sin margen), la estimación final le da ≥ 48 % y el modelo no la contradice (≥ 42 %).
 *  - La cuota no está descolgada (como mucho un 8 % por encima de la justa): nada de «errores de cuota».
 *  - Se elige la de MAYOR probabilidad estimada; a igualdad (±1 punto), la de mejor valor esperado.
 * No se exige confianza Media/Alta: esa nota mide el valor de la apuesta, y aquí se busca seguridad, no valor.
 * Si ninguna cumple, ese día no hay simple (no se fuerza).
 */
export function pickSingle(pool: EvaluatedSelection[]): { sel: EvaluatedSelection; note: string } | { reason: string } {
  const [lo, hi] = SIMPLE_ODDS;
  const rng = `${lo.toFixed(2)}–${hi.toFixed(2)}`.replace(/\./g, ',');
  const inRange = pool.filter((s) => (s.odds as number) >= lo && (s.odds as number) <= hi && !isSecondaryLeg(s));
  const ok = inRange.filter((s) => s.fair !== undefined && s.fair >= 0.5 && s.estimated >= 0.48 && s.prob >= 0.42
    && (s.odds as number) * (s.fair as number) <= 1.08 && !checkFails(s, 3));
  if (!ok.length) {
    return { reason: inRange.length
      ? `Hay ${inRange.length} selección(es) con cuota ${rng}, pero ninguna es lo bastante segura (favorita para el mercado, ≥ 48 % estimado, modelo no en contra, lesiones comprobadas).`
      : `No hay selecciones de ligas principales con cuota ${rng} en partidos pendientes de este día.` };
  }
  const sorted = [...ok].sort((a, b) => (Math.abs(b.estimated - a.estimated) > 0.01 ? b.estimated - a.estimated : (b.ev ?? -1) - (a.ev ?? -1)));
  const sel = sorted[0];
  const ev = sel.ev ?? 0;
  return { sel, note: `La más segura con cuota ${rng}: ${Math.round(sel.estimated * 100)} % estimado (mercado ${Math.round((sel.fair ?? 0) * 100)} %, modelo ${Math.round(sel.prob * 100)} %), VE ${ev >= 0 ? '+' : ''}${(ev * 100).toFixed(1)} %. Elegida entre ${ok.length} candidata(s).` };
}

/** Apuestas de la cartera para un día (las que se puedan formar) y el motivo de cada hueco vacío. */
export function dailyPicks(ds: Dataset, an: Analysis, day: string, now = Date.now()): { entries: HistoryEntry[]; missing: Record<string, string> } {
  const pool = dailyPool(an, day, now);
  const entries: HistoryEntry[] = [];
  const missing: Record<string, string> = {};
  const createdAt = new Date(now).toISOString();
  const phaseOfLegs = (sels: EvaluatedSelection[]) => sels.map((s) => ds.fixtures.find((f) => f.id === s.fixtureId)).filter((f) => !!f).map((f) => phaseOf(f!, now)).sort()[0] ?? 'inicial';
  const base = (slot: string) => ({ id: `daily|${day}|${slot}`, key: `daily|${day}|${slot}`, createdAt, status: 'recomendada' as const, stake: slot === 'simple' ? DAILY_STAKE_SIMPLE : DAILY_STAKE_COMBO, demo: false, result: 'pendiente' as const });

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

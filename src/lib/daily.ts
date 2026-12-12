// Cartera diaria: cada día se eligen UNA apuesta simple (20 €, cuota 1,50–1,90, la más segura; siempre hay simple) y UNA combinada por
// cada cuota objetivo (≈2, 5, 10, 20, 40; 5 € cada una), con dinero ficticio. Se eligen una sola vez al día y no se
// cambian: así el seguimiento es honesto.
import type { Dataset, HistoryEntry } from '../types';
import { buildCombo, COMBO_DEFS, isDrawPick, isSecondaryLeg, localDay, useKey } from './combos';
import type { Analysis, EvaluatedSelection } from './evaluate';
import { legFromSelection, phaseOf } from './historyUtil';
import { CORNER_COMPS, settleSelection } from './model';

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
/**
 * Huecos que se rellenan SIEMPRE (forzando si hace falta): la simple y TODAS las combinadas (decisión del usuario).
 * Al forzar, la de ≈20 puede llevar hasta 8 patas y la de ≈40 hasta 10, siempre con cuota ≤ 2,50 y ≥ 45 % por pata.
 */
export const FORCED_SLOTS = ['simple', ...COMBO_DEFS.map((d) => d.key)];
export const forcedSlots = (_day: string) => FORCED_SLOTS;

/**
 * Inicio del seguimiento: el usuario lo reinició el 10/12/2026 al cambiar el método de las combinadas. Las apuestas
 * anteriores NO se borran (siguen en history.json), solo dejan de contar en el balance de la web y del panel.
 */
export const TRACKING_START = '2026-12-10';
export const inTracking = (day: string) => day >= TRACKING_START;
/**
 * Apuestas que cuentan en el balance del seguimiento (decisión del usuario): la simple de 20 € y las combinadas ≈2 y ≈5
 * de 5 €. Las de ≈10, ≈20 y ≈40 se siguen proponiendo y liquidando, pero quedan fuera del balance.
 */
export const COUNTED_SLOTS = ['simple', 'conservadora', 'equilibrada'];
export const countsInBalance = (slot: string) => COUNTED_SLOTS.includes(slot);
export const slotLabel =(k: string) => DAILY_SLOTS.find((s) => s.key === k)?.label ?? k;

/**
 * Solo mercados que se liquidan solos (sin jugadores: sus estadísticas llegan tarde o no llegan). Los córneres y los
 * tiros, solo en las ligas con estadísticas por partido (football-data.co.uk y BSD).
 */
const settleable = (s: EvaluatedSelection) => {
  if (s.group === 'jugadores') return false;
  if ((s.group === 'corneres' || s.group === 'tiros') && !CORNER_COMPS.includes(s.competition)) return false;
  return settleSelection(s.id, 1, 0, { home: 5, away: 5 }, { ht: { home: 0, away: 0 }, shots: { home: 9, away: 9 } }) !== undefined;
};

/**
 * Mercados con CUOTA APROXIMADA: cuando no llega la cuota real de Winamax (ligas secundarias, córneres), para ambos marcan,
 * más/menos goles, goles de cada equipo y córneres totales se calcula la cuota con la probabilidad estimada y el margen habitual
 * de la casa en ese mercado. Se marca como aproximada en todas partes: hay que comprobarla en la casa antes de apostar.
 */
const EST_FAMILIES = /^(BTTS|OU:(1\.5|2\.5|3\.5)|TT:[HA]:(0\.5|1\.5)|CRN:\d+\.5)$/;
/** Margen de Winamax España en estos mercados (cuotas reales del 12/12/2026: goles 6-8 %, córneres 12 %). */
const EST_MARGIN: Record<string, number> = { goles: 1.07, corneres: 1.12 };
export const EST_ODDS_RANGE: [number, number] = [1.15, 2.5];
export function withEstimatedOdds(s: EvaluatedSelection): EvaluatedSelection | undefined {
  if (s.odds || !EST_FAMILIES.test(s.family)) return undefined;
  const m = EST_MARGIN[s.group];
  if (!m || !(s.estimated > 0)) return undefined;
  const odds = Math.floor((1 / (s.estimated * m)) * 100) / 100;
  if (odds < EST_ODDS_RANGE[0] || odds > EST_ODDS_RANGE[1]) return undefined;
  return { ...s, odds, oddsEstimated: true, ev: s.estimated * odds - 1, bookmaker: undefined };
}

/**
 * Selecciones del día que aún no han empezado, liquidables automáticamente: las de cuota real de la casa y, para
 * ambos marcan, goles y córneres, las de cuota aproximada. Sin empates: casi nunca tienen sentido.
 */
export function dailyPool(an: Analysis, day: string, now = Date.now()): EvaluatedSelection[] {
  const out: EvaluatedSelection[] = [];
  for (const s of an.selections) {
    if (localDay(s.kickoff) !== day || new Date(s.kickoff).getTime() <= now || !settleable(s) || isDrawPick(s)) continue;
    if (s.odds) out.push(s);
    else { const e = withEstimatedOdds(s); if (e) out.push(e); }
  }
  return out;
}

const checkFails = (s: EvaluatedSelection, id: number) => s.checks.find((c) => c.id === id)?.pass === false;

/**
 * La simple del día: cuota entre 1,50 y 1,90, lógica y lo más segura posible.
 *  - Liga principal, mercado que se liquida solo y lesiones comprobadas.
 *  - El mercado la ve favorita (≥ 50 % sin margen), la estimación final le da ≥ 48 % y el modelo no la contradice (≥ 42 %).
 *  - La cuota no está descolgada (como mucho un 8 % por encima de la justa): nada de «errores de cuota».
 *  - Se elige la de MAYOR probabilidad estimada; a igualdad (±1 punto), la de mejor valor esperado.
 * No se exige confianza Media/Alta: esa nota mide el valor de la apuesta, y aquí se busca seguridad, no valor.
 * Si ninguna cumple, la simple se FUERZA igualmente (decisión del usuario: siempre hay simple), por escalones:
 *  1. la de mayor probabilidad estimada con cuota 1,50–1,90 de ligas principales que no falle las lesiones;
 *  2. la de mayor probabilidad con cuota 1,50–1,90 de cualquier liga;
 *  3. si no hay ninguna en ese rango, la de cuota más cercana al rango (a igualdad, la más probable).
 * Solo no hay simple si ese día no queda ningún partido pendiente con cuotas.
 */
export function pickSingle(pool: EvaluatedSelection[]): { sel: EvaluatedSelection; note: string; forced?: boolean } | { reason: string } {
  const [lo, hi] = SIMPLE_ODDS;
  const rng = `${lo.toFixed(2)}–${hi.toFixed(2)}`.replace(/\./g, ',');
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const facts = (s: EvaluatedSelection) => `${pct(s.estimated)} estimado (mercado ${s.fair !== undefined ? pct(s.fair) : '—'}, modelo ${pct(s.prob)}), VE ${(s.ev ?? 0) >= 0 ? '+' : ''}${((s.ev ?? 0) * 100).toFixed(1)} %`;
  const byProb = (a: EvaluatedSelection, b: EvaluatedSelection) => (Math.abs(b.estimated - a.estimated) > 0.01 ? b.estimated - a.estimated : (b.ev ?? -1) - (a.ev ?? -1));
  const inRangeAll = pool.filter((s) => (s.odds as number) >= lo && (s.odds as number) <= hi);
  const inRange = inRangeAll.filter((s) => !isSecondaryLeg(s));
  const ok = inRange.filter((s) => s.fair !== undefined && s.fair >= 0.5 && s.estimated >= 0.48 && s.prob >= 0.42
    && (s.odds as number) * (s.fair as number) <= 1.08 && !checkFails(s, 3));
  if (ok.length) {
    const sel = [...ok].sort(byProb)[0];
    return { sel, note: `La más segura con cuota ${rng}: ${facts(sel)}. Elegida entre ${ok.length} candidata(s).` };
  }
  const why = 'ninguna pasaba los filtros de seguridad (favorita para el mercado, ≥ 48 % estimado, modelo no en contra, lesiones comprobadas)';
  const step1 = inRange.filter((s) => !checkFails(s, 3));
  if (step1.length) {
    const sel = [...step1].sort(byProb)[0];
    return { sel, forced: true, note: `Forzada: ${why}. Es la más probable con cuota ${rng} de ligas principales: ${facts(sel)}.` };
  }
  if (inRangeAll.length) {
    const sel = [...inRangeAll].sort(byProb)[0];
    return { sel, forced: true, note: `Forzada: ${why}. Es la más probable con cuota ${rng} (cualquier liga): ${facts(sel)}.` };
  }
  if (pool.length) {
    const dist = (s: EvaluatedSelection) => { const o = s.odds as number; return o < lo ? lo - o : o > hi ? o - hi : 0; };
    const sel = [...pool].sort((a, b) => (Math.abs(dist(a) - dist(b)) > 0.005 ? dist(a) - dist(b) : byProb(a, b)))[0];
    return { sel, forced: true, note: `Forzada y fuera de rango: no quedaba ninguna selección con cuota ${rng}. Es la de cuota más cercana (${(sel.odds as number).toFixed(2).replace('.', ',')}): ${facts(sel)}.` };
  }
  return { reason: 'No queda ningún partido pendiente con cuotas este día.' };
}

/** Apuestas de la cartera para un día (las que se puedan formar) y el motivo de cada hueco vacío. */
export function dailyPicks(ds: Dataset, an: Analysis, day: string, now = Date.now()): { entries: HistoryEntry[]; missing: Record<string, string> } {
  const pool = dailyPool(an, day, now);
  const entries: HistoryEntry[] = [];
  const missing: Record<string, string> = {};
  const createdAt = new Date(now).toISOString();
  const phaseOfLegs = (sels: EvaluatedSelection[]) => sels.map((s) => ds.fixtures.find((f) => f.id === s.fixtureId)).filter((f) => !!f).map((f) => phaseOf(f!, now)).sort()[0] ?? 'inicial';
  const base = (slot: string) => ({ id: `daily|${day}|${slot}`, key: `daily|${day}|${slot}`, createdAt, status: 'recomendada' as const, stake: slot === 'simple' ? DAILY_STAKE_SIMPLE : DAILY_STAKE_COMBO, demo: false, result: 'pendiente' as const });

  // Veces que se usa cada selección en las apuestas del día: así las combinadas no repiten siempre las mismas
  const uses = new Map<string, number>();
  const mark = (sels: EvaluatedSelection[]) => { for (const s of sels) uses.set(useKey(s), (uses.get(useKey(s)) ?? 0) + 1); };

  // La simple del día, siempre con cuota real de la casa
  const single = pickSingle(pool.filter((s) => !s.oddsEstimated));
  if ('sel' in single) {
    const s = single.sel;
    mark([s]);
    entries.push({ ...base('simple'), phase: phaseOfLegs([s]), kind: 'simple', legs: [legFromSelection(s)], totalOdds: s.odds as number, jointProb: s.estimated, daily: { day, slot: 'simple', note: single.note } });
  } else missing.simple = single.reason;

  for (const def of COMBO_DEFS) {
    const c = buildCombo(pool, def, 'probabilidad', 0, now, day, forcedSlots(day).includes(def.key), uses);
    if (c.noProposalReason || !c.legs.length) { missing[def.key] = c.noProposalReason ?? 'Sin propuesta.'; continue; }
    mark(c.legs);
    const note = c.tier === 'forzada' ? 'Forzada: ninguna combinación pasaba los filtros de calidad ni los «con sentido»; son las selecciones más probables del día con cuota.'
      : c.tier === 'sensata' ? 'Combinada «con sentido»: favoritos razonables y, en parte, goles, ambos marcan o córneres probables (ninguna combinación superaba hoy todos los filtros de valor).' : 'Combinada de mayor probabilidad que supera todos los filtros de calidad.';
    entries.push({
      ...base(def.key), phase: phaseOfLegs(c.legs), kind: 'combinada', comboType: c.tier === 'forzada' ? `${def.label} (forzada)` : c.tier === 'sensata' ? `${def.label} (con sentido)` : def.label, comboMode: 'probabilidad',
      legs: c.legs.map(legFromSelection), totalOdds: +c.totalOdds.toFixed(2), jointProb: c.jointProb, daily: { day, slot: def.key, note },
    });
  }
  return { entries, missing };
}

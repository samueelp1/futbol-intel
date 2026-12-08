// Actualización automática mientras el servidor está encendido. Cada minuto decide qué hace falta:
//  · Alineaciones: partidos que empiezan en < 75 min sin XI confirmado → consulta cada 5 min.
//  · Datos generales (partidos, resultados, lesiones según su caché): cada 30 min.
//  · Cuotas: solo de competiciones con partidos en las próximas 36 h, como mucho cada 6 h
//    (cada 2 h si un partido empieza en < 3 h) y solo si quedan créditos para el resto del mes.
import { COMPETITION_IDS, type CompetitionId, type Dataset, type RefreshSource } from '../src/types';
import { afQuota, AF_RESERVE } from './providers/apiFootball';
import { oddsCacheAgeMin, oddsCostPerComp, oddsQuota } from './providers/oddsApi';
import type { Keys } from './snapshot';
import { currentRun, getLatest, runRefresh } from './state';
import { readJsonFile, writeJsonFile } from './util';

interface Settings { autoRefresh: boolean }
interface SchedState { lastLineupCheck: Record<string, string>; lastTick?: string; lastAction?: string; lastError?: string }

const settings: Settings = { autoRefresh: true, ...readJsonFile<Partial<Settings>>('settings.json', {}) };
const st: SchedState = { lastLineupCheck: {}, ...readJsonFile<Partial<SchedState>>('scheduler.json', {}) };

const BASE_EVERY_MIN = 30;
const LINEUP_EVERY_MIN = 5;
const LINEUP_WINDOW_MIN = 75;

export const getSettings = () => settings;
/** En el ordenador, con la app ya funcionando en GitHub (lo pone el .bat): no se actualiza solo, para no gastar dos veces
 *  las mismas cuotas y peticiones. Los datos llegan de la nube al abrir; «Actualizar» sigue funcionando a mano. */
export const cloudMode = () => process.env.ACTUALIZACION_AUTO === 'off';
export function setAutoRefresh(on: boolean) {
  settings.autoRefresh = on;
  writeJsonFile('settings.json', settings);
}

/** Días que quedan del mes (incluido hoy), para repartir los créditos de cuotas. */
function daysLeftInMonth(d = new Date()) {
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return end - d.getDate() + 1;
}

export function oddsBudget(keys: Keys) {
  const daysLeft = daysLeftInMonth();
  const reserve = 40 + 10 * daysLeft; // créditos que se guardan para el resto del mes y para «Actualizar»
  return { remaining: oddsQuota.remaining, reserve, daysLeft, costPerComp: oddsCostPerComp(keys.oddsRegions) };
}

const minsTo = (iso: string, now: number) => (new Date(iso).getTime() - now) / 60e3;
const bothConfirmed = (f: Dataset['fixtures'][number]) => f.lineups?.home.status === 'confirmada' && f.lineups.away.status === 'confirmada';

/** Partidos cuya alineación toca vigilar ahora. */
export function lineupWatch(ds: Dataset | null, now = Date.now()) {
  if (!ds) return [];
  return ds.fixtures.filter((f) => f.status === 'programado' && minsTo(f.kickoff, now) <= LINEUP_WINDOW_MIN && minsTo(f.kickoff, now) > -20 && !bothConfirmed(f));
}

/** Competiciones cuyas cuotas conviene renovar ahora y que caben en el presupuesto de créditos. */
export function oddsDue(ds: Dataset | null, keys: Keys, now = Date.now()): CompetitionId[] {
  if (!ds || !keys.odds) return [];
  const b = oddsBudget(keys);
  const soon = ds.fixtures.filter((f) => f.status === 'programado' && minsTo(f.kickoff, now) > 0 && minsTo(f.kickoff, now) < 36 * 60).sort((a, c) => a.kickoff.localeCompare(c.kickoff));
  const out: CompetitionId[] = [];
  let spent = 0;
  // Primero las competiciones que juegan antes (la cartera del día se elige con sus cuotas). De madrugada no se
  // gastan créditos salvo que un partido empiece en < 3 h.
  const night = new Date(now).getHours() < 8;
  const firstOf = (c: CompetitionId) => soon.find((f) => f.competition === c);
  const order = COMPETITION_IDS.filter((c) => firstOf(c)).sort((a, c) => firstOf(a)!.kickoff.localeCompare(firstOf(c)!.kickoff));
  for (const c of order) {
    const first = firstOf(c)!;
    if (night && minsTo(first.kickoff, now) > 180) continue;
    const age = oddsCacheAgeMin(c, keys.odds, keys.oddsRegions);
    const maxAge = minsTo(first.kickoff, now) < 180 ? 120 : 360;
    if (age !== undefined && age < maxAge) continue;
    const cost = oddsCostPerComp(keys.oddsRegions, c);
    if (b.remaining !== undefined && b.remaining - spent - cost < b.reserve) continue;
    out.push(c);
    spent += cost;
  }
  return out;
}

export function schedulerStatus(keys: Keys) {
  const ds = getLatest();
  return {
    enabled: settings.autoRefresh && !cloudMode(),
    cloud: cloudMode(),
    lastTick: st.lastTick,
    lastAction: st.lastAction,
    lastError: st.lastError,
    everyMin: { base: BASE_EVERY_MIN, lineups: LINEUP_EVERY_MIN, lineupWindow: LINEUP_WINDOW_MIN },
    watchingLineups: lineupWatch(ds).map((f) => ({ fixtureId: f.id, label: `${ds!.teams[f.homeId]?.name} vs ${ds!.teams[f.awayId]?.name}`, kickoff: f.kickoff })),
    oddsBudget: oddsBudget(keys),
    oddsDueNow: oddsDue(ds, keys),
    apiFootball: { ...afQuota, reserve: AF_RESERVE },
  };
}

/** Una comprobación del programador: hace la actualización que toque ahora. Devuelve lo que hizo (o nada). */
export async function schedulerTick(k: Keys): Promise<string | undefined> {
  st.lastTick = new Date().toISOString();
  if (!settings.autoRefresh || !k.footballData || currentRun()) return undefined;
  const now = Date.now();
  const ds = getLatest();
  // Cada 5 min desde 75 min antes; cada 3 min en los últimos 45 (API-Football publica los XI 20-40 min antes)
  const every = (f: Dataset['fixtures'][number]) => (minsTo(f.kickoff, now) <= 45 ? 3 : LINEUP_EVERY_MIN) * 60e3 - 15e3;
  const watch = lineupWatch(ds, now).filter((f) => !st.lastLineupCheck[f.id] || now - new Date(st.lastLineupCheck[f.id]).getTime() >= every(f));
  const odds = oddsDue(ds, k, now);
  const stale = !ds || ds.mode !== 'live' || now - new Date(ds.generatedAt).getTime() >= BASE_EVERY_MIN * 60e3;
  if (!watch.length && !odds.length && !stale) { writeJsonFile('scheduler.json', st); return undefined; }
  const force: RefreshSource[] = watch.length ? ['alineaciones'] : [];
  const reasons = [watch.length ? `alineaciones de ${watch.length} partido(s)` : '', odds.length ? `cuotas ${odds.join(', ')}` : '', stale ? 'datos generales' : ''].filter(Boolean);
  try {
    await runRefresh(k, watch.length ? 'alineaciones' : 'automatica', { force, oddsRefresh: odds });
    for (const f of watch) st.lastLineupCheck[f.id] = new Date().toISOString();
    // Limpieza de partidos antiguos
    for (const id of Object.keys(st.lastLineupCheck)) if (now - new Date(st.lastLineupCheck[id]).getTime() > 2 * 86400e3) delete st.lastLineupCheck[id];
    st.lastAction = `${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}: ${reasons.join(' + ')}`;
    st.lastError = undefined;
  } catch (e) {
    st.lastError = (e as Error).message;
  }
  writeJsonFile('scheduler.json', st);
  return st.lastError ? `error: ${st.lastError}` : st.lastAction;
}

export function startScheduler(keys: () => Keys) {
  if (cloudMode()) return;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await schedulerTick(keys()); } finally { busy = false; }
  };
  setTimeout(run, 5000); // primera comprobación al arrancar
  setInterval(run, 60e3);
}

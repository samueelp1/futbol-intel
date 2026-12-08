// Estado en vivo del servidor: última instantánea, ejecución de actualizaciones (una cada vez),
// detección de cambios, registro y liquidación automáticos del histórico, y bitácora de ejecuciones.
import { analyze, bookFor, PLAY_BOOK, type Analysis } from '../src/lib/evaluate';
import { autoResult, legResult, payoutOdds, valueEntries } from '../src/lib/historyUtil';
import { DAILY_LOCK_HOUR, dailyPicks, forcedSlots } from '../src/lib/daily';
import { localDay } from '../src/lib/combos';
import { COMPETITION_IDS, type ChangeEvent, type DailyDay, type CompetitionId, type Dataset, type RefreshReport, type RefreshSource, type RefreshTrigger } from '../src/types';
import { computeChanges } from './diff';
import { appendHistory, loadHistory, settleHistory, updateLegResults } from './history';
import { oaEventProps, oaEvents, oddsCacheAgeMin, oddsQuota } from './providers/oddsApi';
import { FOOT_PROP_MARKETS, fixtureHasPlayers, footPropCost, readFootProps, writeFootProps } from './footProps';
import { matchFixtures } from './util';
import { buildLiveSnapshot, type Keys } from './snapshot';
import { fetchLog, readJsonFile, writeJsonFile } from './util';

export interface RunLog {
  at: string;
  trigger: RefreshTrigger;
  forced: RefreshSource[];
  durationMs: number;
  requests: Record<string, number>;
  errors: number;
  changes: number;
  recorded: number;
  settled: number;
  ok: boolean;
  error?: string;
}

let latest: Dataset | null = readJsonFile<Dataset | null>('snapshot.json', null);
let latestAn: Analysis | null = null;
let version = latest?.version ?? 0;
let running: Promise<Dataset> | null = null;
let current: { trigger: RefreshTrigger; startedAt: string } | null = null;
const runs: RunLog[] = readJsonFile<RunLog[]>('runs.json', []);
const changes: ChangeEvent[] = readJsonFile<ChangeEvent[]>('changes.json', []);

export const getLatest = () => latest;
export const getVersion = () => version;
export const getRuns = () => runs;
export const getChanges = () => changes;
export const currentRun = () => current;

export interface RefreshRequest {
  force: RefreshSource[];
  /** Competiciones cuyas cuotas se pueden descargar ('todas' = las que tengan partidos próximos). */
  oddsRefresh: CompetitionId[] | 'todas';
  lineupFixtureId?: string;
  days?: number;
}

type OddsLog = Record<string, { last: number; lastAt: string }>;

export async function runRefresh(keys: Keys, trigger: RefreshTrigger, req: RefreshRequest): Promise<Dataset> {
  // Las actualizaciones se encadenan: nunca dos a la vez (evita duplicar peticiones y cuota)
  while (running) await running.catch(() => undefined);
  const p = doRefresh(keys, trigger, req);
  running = p;
  try {
    return await p;
  } finally {
    running = null;
    current = null;
  }
}

async function doRefresh(keys: Keys, trigger: RefreshTrigger, req: RefreshRequest): Promise<Dataset> {
  const t0 = Date.now();
  const startIso = new Date(t0).toISOString();
  current = { trigger, startedAt: startIso };
  const force = new Set(req.force);
  try {
    const ds = await buildLiveSnapshot(keys, {
      days: req.days ?? 7, competitions: COMPETITION_IDS, force,
      oddsRefresh: req.oddsRefresh === 'todas' ? COMPETITION_IDS : req.oddsRefresh, lineupFixtureId: req.lineupFixtureId,
    });
    const at = new Date().toISOString();
    if (!latestAn && latest) latestAn = analyze(latest, bookFor(latest));
    const an = analyze(ds, bookFor(ds));
    const ch = computeChanges(latest, ds, latestAn, an, at);

    // Histórico: registrar value bets nuevas (por fase) y liquidar lo que ya tenga resultado
    let recorded = appendHistory(valueEntries(ds, an));
    // Cartera diaria: 1 simple + 1 combinada por cuota objetivo, elegidas una sola vez por día
    recorded += lockDailyPicks(ds, an);
    const oLog = readJsonFile<OddsLog>('oddsLog.json', {});
    // Cuota de cierre de la MISMA casa con la que se registró (Winamax tiene su propio registro)
    const closing = (fixtureId: string, sel: string, book?: string) => oLog[`${fixtureId}|${sel}${book === PLAY_BOOK ? `|${PLAY_BOOK}` : ''}`]?.last;
    const toSettle = loadHistory().flatMap((e) => {
      const result = autoResult(e, ds.fixtures, ds.players);
      if (!result) return [];
      const legsClosing = e.legs.map((l) => closing(l.fixtureId, l.selectionId, l.bookmaker));
      const closingOdds = legsClosing.every((x) => x) ? +legsClosing.reduce((a, b) => (a as number) * (b as number), 1)!.toFixed(2) : undefined;
      const settledOdds = result === 'ganada' ? payoutOdds(e, e.legs.map((l) => legResult(l, ds.fixtures, ds.players))) : undefined;
      return [{ id: e.id, result, closingOdds, settledOdds, by: 'auto' as const }];
    });
    const settled = toSettle.length ? settleHistory(toSettle).length : 0;
    updateLegResults(ds.fixtures, ds.players);
    ds.dailyLog = readJsonFile<Record<string, DailyDay>>('dailyLog.json', {});

    // Peticiones reales hechas en esta ejecución (las servidas desde caché no cuentan)
    const mine = fetchLog.filter((l) => l.at >= startIso);
    const requests: Record<string, number> = {};
    for (const l of mine) if (!l.cached) requests[l.source] = (requests[l.source] ?? 0) + 1;
    const errors = mine.filter((l) => !l.ok).length;

    const notes: string[] = [];
    if (keys.odds) {
      const comps = [...new Set(ds.fixtures.filter((f) => f.status === 'programado').map((f) => f.competition))];
      const ages = comps.map((c) => ({ c, age: oddsCacheAgeMin(c, keys.odds!, keys.oddsRegions) })).filter((x) => x.age !== undefined && x.age > 20);
      if (ages.length) notes.push(`Cuotas reutilizadas para ahorrar créditos: ${ages.map((x) => `${x.c} (hace ${fmtAge(x.age!)})`).join(', ')}.`);
    }
    if (!ds.coverage.lineups) notes.push('Sin alineaciones en esta actualización: se publican ~1 h antes del partido.');

    const report: RefreshReport = { trigger, at, durationMs: Date.now() - t0, forced: [...force], requests, errors, changes: ch, recorded, settled, notes };
    ds.version = ++version;
    ds.refresh = report;
    latest = ds;
    latestAn = an;
    writeJsonFile('snapshot.json', ds);
    changes.unshift(...ch);
    changes.splice(300);
    writeJsonFile('changes.json', changes);
    pushRun({ at, trigger, forced: [...force], durationMs: report.durationMs, requests, errors, changes: ch.length, recorded, settled, ok: true });
    return ds;
  } catch (e) {
    pushRun({ at: new Date().toISOString(), trigger, forced: [...force], durationMs: Date.now() - t0, requests: {}, errors: 1, changes: 0, recorded: 0, settled: 0, ok: false, error: (e as Error).message });
    throw e;
  }
}

/**
 * Elige las apuestas de la cartera del día (hora local del servidor) en la primera actualización a partir de las
 * DAILY_LOCK_HOUR, solo con partidos que aún no han empezado. Una vez elegidas no se cambian. Si hay partidos ese día
 * pero todavía no hay cuotas, se espera a la siguiente actualización.
 */
function lockDailyPicks(ds: Dataset, an: Analysis, nowMs = Date.now()): number {
  // En el ordenador se desactiva cuando la cartera la lleva GitHub (CARTERA_DIARIA=off): una sola fuente de verdad
  if (ds.mode !== 'live' || process.env.CARTERA_DIARIA === 'off') return 0;
  const now = new Date(nowMs);
  if (now.getHours() < DAILY_LOCK_HOUR) return 0;
  const day = localDay(now.toISOString());
  const log = readJsonFile<Record<string, DailyDay>>('dailyLog.json', {});
  const pending = ds.fixtures.filter((f) => f.status === 'programado' && localDay(f.kickoff) === day && new Date(f.kickoff).getTime() > nowMs);
  const withOdds = an.selections.some((s) => s.odds && localDay(s.kickoff) === day && new Date(s.kickoff).getTime() > nowMs);
  if (log[day]) {
    // Día ya elegido con algún hueco obligatorio vacío (simple, ≈2, 5 o 10; p. ej. de antes de que fueran obligatorios):
    // se rellenan solo esos huecos, con partidos que aún no han empezado. Lo ya elegido no se toca.
    const holes = forcedSlots(day).filter((k) => log[day].missing?.[k]);
    if (!holes.length || !withOdds) return 0;
    const fill = dailyPicks(ds, an, day, nowMs).entries.filter((e) => e.daily && holes.includes(e.daily.slot));
    if (!fill.length) return 0;
    const added = appendHistory(fill);
    const missingNow = { ...log[day].missing };
    for (const e of fill) delete missingNow[e.daily!.slot];
    log[day] = { ...log[day], picks: log[day].picks + added, missing: missingNow };
    writeJsonFile('dailyLog.json', log);
    return added;
  }
  if (pending.length && !withOdds) return 0;
  const { entries, missing } = dailyPicks(ds, an, day, nowMs);
  const added = appendHistory(entries);
  log[day] = { lockedAt: now.toISOString(), picks: entries.length, missing };
  writeJsonFile('dailyLog.json', log);
  return added;
}

function pushRun(r: RunLog) {
  runs.unshift(r);
  runs.splice(60);
  writeJsonFile('runs.json', runs);
}

export const fmtAge = (min: number) => (min < 90 ? `${Math.round(min)} min` : min < 2880 ? `${(min / 60).toFixed(1)} h` : `${Math.round(min / 1440)} días`);

/**
 * Carga bajo demanda las cuotas de jugadores (goleador, tiros, tiros a puerta) de los partidos indicados.
 * Cada partido cuesta footPropCost créditos; nunca se baja de la reserva mínima. Después se recalcula la
 * instantánea sin descargar nada más.
 */
export async function loadFootballProps(keys: Keys, fixtureIds: string[], minReserve = 20): Promise<{ ds: Dataset; loaded: number; skipped: string[] }> {
  if (!keys.odds) throw new Error('Falta ODDS_API_KEY en .env');
  const ds0 = latest;
  if (!ds0) throw new Error('Aún no hay datos: pulsa «Actualizar» primero.');
  const cost = footPropCost(keys.oddsRegions);
  const store = readFootProps();
  const skipped: string[] = [];
  let loaded = 0;
  const events = new Map<string, { id: string; home_team: string; away_team: string; commence_time: string }[]>();
  for (const fid of fixtureIds) {
    const fx = ds0.fixtures.find((f) => f.id === fid && f.status === 'programado');
    const label = fx ? `${ds0.teams[fx.homeId]?.name} vs ${ds0.teams[fx.awayId]?.name}` : fid;
    if (!fx) { skipped.push(`${label}: partido no disponible`); continue; }
    if (!fixtureHasPlayers(fx, ds0.players)) { skipped.push(`${label}: sin estadísticas de jugadores de estos equipos (solo Premier League, LaLiga y Serie A)`); continue; }
    if (oddsQuota.remaining !== undefined && oddsQuota.remaining - cost < minReserve) { skipped.push(`${label}: quedan ${oddsQuota.remaining} créditos (reserva mínima ${minReserve})`); continue; }
    if (!events.has(fx.competition)) events.set(fx.competition, (await oaEvents(fx.competition, keys.odds)).data);
    const pair = [...matchFixtures(events.get(fx.competition)!, [fx], (e) => ({ home: e.home_team, away: e.away_team, at: e.commence_time }), (f) => ({ home: ds0.teams[f.homeId].name, away: ds0.teams[f.awayId].name, at: f.kickoff }))][0];
    if (!pair) { skipped.push(`${label}: la casa aún no publica el partido`); continue; }
    const r = await oaEventProps(fx.competition, pair[0].id, keys.odds, keys.oddsRegions, FOOT_PROP_MARKETS);
    store[fid] = { fetchedAt: r.fetchedAt, eventId: pair[0].id, data: r.data };
    if (!r.data.bookmakers?.length) skipped.push(`${label}: aún no hay cuotas de jugadores publicadas`);
    else loaded++;
  }
  writeFootProps(store);
  const ds = await runRefresh(keys, 'manual', { force: [], oddsRefresh: [] });
  return { ds, loaded, skipped };
}

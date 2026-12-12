// BSD — sports.bzzoiro.com (plan gratuito: 7.500 consultas/día). Da lo que API-Football dejó de dar: bajas por partido,
// alineaciones (probables y confirmadas), resultados de todas nuestras ligas, árbitros y estadísticas con xG.
// Comprobado el 12/12/2026 contra nuestras fuentes: mismos resultados en los 73 partidos terminados comparados, tiros y
// córneres iguales a football-data.co.uk en las 5 grandes ligas. No dice de dónde saca los datos: complementa, nunca
// es la única fuente de lo que ya teníamos. Su licencia permite mostrarlos en una web y guardarlos para uso propio.
import type { Availability, CompetitionId, Player, Position, SourceRef } from '../../src/types';
import { cachedJson, readJsonFile, sleep, writeJsonFile } from '../util';
import type { CoUkRow } from './footballDataCoUk';

const BASE = 'https://sports.bzzoiro.com/api/v2';
export const BSD_URL = 'https://sports.bzzoiro.com';
/** Id de liga en BSD de cada competición nuestra. */
export const BSD_LEAGUES: Partial<Record<CompetitionId, number>> = { PL: 1, PPL: 2, PD: 3, SA: 4, BL1: 5, FL1: 6, CL: 7, EL: 8, DED: 10, TSL: 11, NOR: 54 };

export interface BsdEvent {
  id: number; league_id: number; season_id?: number; event_date: string; status: string;
  home_team_id: number; home_team: string; away_team_id: number; away_team: string;
  /** Goles a los 90 minutos (la prórroga va aparte): lo que liquida las apuestas */
  home_score: number | null; away_score: number | null;
  home_score_ht?: number | null; away_score_ht?: number | null;
  referee_id?: number | null; replaced_by?: number | null;
}
interface BsdPlayer { id: number; name: string; short_name?: string; position?: string; jersey_number?: number }
export interface BsdSide { team_id: number; team_name: string; formation?: string; confidence?: number | null; players: BsdPlayer[]; substitutes?: BsdPlayer[] }
export interface BsdOut { id: number; name: string; short_name?: string; status: string; reason?: string }
export interface BsdLineups {
  event_id: number; lineup_status: 'confirmed' | 'predicted' | 'unavailable';
  lineups: { home: BsdSide; away: BsdSide } | null;
  unavailable_players: { home?: BsdOut[]; away?: BsdOut[] } | null;
  updated_at: string | null;
}

const auth = (key: string) => ({ Authorization: `Token ${key}`, Accept: 'application/json' });
const get = <T>(key: string, path: string, ttlMin: number, force = false) => cachedJson<T>('BSD', BASE + path, auth(key), ttlMin, force);

/** Partidos de una competición entre dos fechas (AAAA-MM-DD, incluidas). */
export async function bsdEvents(comp: CompetitionId, from: string, to: string, key: string, ttlMin = 10) {
  const r = await get<{ results?: BsdEvent[] } | BsdEvent[]>(key, `/events/?league_id=${BSD_LEAGUES[comp]}&date_from=${from}&date_to=${to}&limit=200`, ttlMin);
  const list = Array.isArray(r.data) ? r.data : r.data.results;
  if (!Array.isArray(list)) throw new Error('respuesta de partidos con otro formato');
  return { events: list, fetchedAt: r.fetchedAt };
}

/** Bajas y alineaciones de un partido. */
export const bsdLineups = (id: number, key: string, ttlMin: number) => get<BsdLineups>(key, `/events/${id}/lineups/`, ttlMin);

/** Nombre del árbitro (no cambia: caché de 13 días). */
export async function bsdReferee(id: number, key: string) {
  const r = await get<{ name?: string }>(key, `/referees/${id}/`, 13 * 1440);
  return { name: r.data.name, fetchedAt: r.fetchedAt };
}

const REASONS: [RegExp, string][] = [
  [/cruciate/i, 'Rotura de ligamento cruzado'], [/hamstring/i, 'Lesión en los isquiotibiales'], [/meniscus/i, 'Lesión de menisco'], [/achilles/i, 'Lesión en el tendón de Aquiles'],
  [/broken|fracture/i, 'Fractura'], [/muscle/i, 'Lesión muscular'], [/thigh/i, 'Lesión en el muslo'], [/ankle/i, 'Lesión de tobillo'], [/knee/i, 'Lesión de rodilla'], [/calf/i, 'Lesión en el gemelo'],
  [/groin/i, 'Lesión en la ingle'], [/foot|toe|heel/i, 'Lesión en el pie'], [/back/i, 'Lesión de espalda'], [/shoulder/i, 'Lesión de hombro'], [/head|concussion/i, 'Golpe en la cabeza'], [/ligament/i, 'Lesión de ligamentos'],
  [/knock|discomfort/i, 'Golpe o molestias'], [/illness|virus|flu/i, 'Enfermedad'], [/yellow_card_accum/i, 'Sanción por acumulación de amarillas'], [/red_card/i, 'Sanción por expulsión'], [/suspension/i, 'Sanción'],
  [/coach_decision/i, 'Decisión del entrenador'], [/national_team/i, 'Con su selección'], [/personal/i, 'Motivos personales'],
];

/** Convierte una baja de BSD en la nuestra (sin el impacto, que se calcula después). */
export function bsdAbsence(o: BsdOut): Pick<Availability, 'type' | 'status' | 'detail'> {
  const raw = o.reason ?? '';
  const detail = REASONS.find(([re]) => re.test(raw))?.[1] ?? (raw.replace(/_/g, ' ') || 'Baja');
  if (/suspend/i.test(o.status)) return { type: 'sancion', status: 'no_disponible', detail };
  if (/doubt|question/i.test(o.status)) return { type: 'duda', status: 'duda', detail };
  return { type: 'lesion', status: 'no_disponible', detail };
}

/** Bajas de un equipo sin los jugadores que ya salen en su alineación confirmada (la lista de bajas puede ir atrasada). */
export function bsdOuts(l: BsdLineups, side: 'home' | 'away'): BsdOut[] {
  const outs = l.unavailable_players?.[side] ?? [];
  if (l.lineup_status !== 'confirmed' || !l.lineups) return outs;
  const called = new Set([...l.lineups[side].players, ...(l.lineups[side].substitutes ?? [])].map((p) => p.id));
  return outs.filter((o) => !called.has(o.id));
}

// ---------- Plantilla y totales de temporada de cada jugador (Bundesliga y Ligue 1) ----------
interface SquadRes { players?: { id: number; position?: string }[] }
export interface BsdPlayerStats {
  player: { id: number; name: string; short_name?: string }; matches?: number; minutes?: number; goals?: number; goal_assist?: number;
  total_shots?: number; shots_on_target?: number; fouls?: number; yellow_card?: number; red_card?: number; expected_goals?: number; expected_assists?: number;
}
const POS: Record<string, Position> = { G: 'GK', D: 'DF', M: 'MF', F: 'FW', A: 'FW' };

/**
 * Jugador de la app. BSD no da las titularidades: se estiman con los minutos (80 por titularidad y 20 por suplencia) y
 * se marcan como estimadas.
 */
export function bsdPlayer(r: BsdPlayerStats, position: string | undefined, teamId: string, teamGames: number, source: SourceRef): Player | undefined {
  const min = r.minutes ?? 0, apps = r.matches ?? 0, pos = POS[(position ?? '')[0]?.toUpperCase() ?? ''];
  if (min <= 0 || apps <= 0 || !pos) return undefined;
  const starts = Math.max(0, Math.min(apps, Math.round((min - 20 * apps) / 60)));
  return {
    id: `BSD-${r.player.id}`, name: r.player.name, aliases: r.player.short_name ? [r.player.short_name] : [], teamId, position: pos,
    apps, starts, minutes: min, goals: r.goals ?? 0, xg: r.expected_goals, xa: r.expected_assists, assists: r.goal_assist ?? 0,
    shots: r.total_shots, sot: r.shots_on_target, fouls: r.fouls, yellow: r.yellow_card ?? 0, red: r.red_card,
    startProb: +Math.min(0.97, starts / Math.max(apps, teamGames)).toFixed(2), startProbEstimated: true,
    minutesIfStart: starts ? Math.max(55, Math.min(90, Math.round((min - 20 * (apps - starts)) / starts))) : 75, source,
  };
}

/** Jugadores de un equipo con sus totales de liga (2 consultas; se guardan 12 h). */
export async function bsdTeamPlayers(comp: CompetitionId, team: { bsdId: number; seasonId: number; id: string; games: number }, key: string): Promise<Player[]> {
  const sq = await get<SquadRes>(key, `/teams/${team.bsdId}/squad/`, 720);
  const st = await get<{ players?: BsdPlayerStats[] }>(key, `/teams/${team.bsdId}/player-stats/?season_id=${team.seasonId}&league_id=${BSD_LEAGUES[comp]}`, 720);
  const pos = new Map((sq.data.players ?? []).map((p) => [p.id, p.position]));
  const src: SourceRef = { name: 'BSD — estadísticas de jugadores', url: BSD_URL, fetchedAt: st.fetchedAt, verification: 'no_verificado' };
  // Solo los que siguen en la plantilla
  return (st.data.players ?? []).filter((p) => pos.has(p.player.id)).flatMap((p) => bsdPlayer(p, pos.get(p.player.id), team.id, team.games, src) ?? []);
}

// ---------- Estadísticas de partidos terminados ----------
// La respuesta completa es muy grande (mapa de tiros, posiciones…): se guarda solo lo que usamos y no se vuelve a pedir.
type Side = { xg?: { actual?: number | null }; total_shots?: number; shots_on_target?: number; corner_kicks?: number; fouls?: number; yellow_cards?: number; red_cards?: number };
interface StatRow { at: string; row: Partial<CoUkRow> }
const STORE = 'bsdStats.json';
/** Consultas de estadísticas por ejecución como mucho (la primera vez hay que traer toda la fase de liga europea). */
const MAX_PER_RUN = 150;

export function bsdStatRow(home: Side | undefined, away: Side | undefined, estimated: boolean): Partial<CoUkRow> | undefined {
  if (home?.total_shots === undefined || away?.total_shots === undefined) return undefined;
  const n = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : undefined);
  const xh = n(home.xg?.actual), xa = n(away.xg?.actual);
  return {
    // xG calculado por BSD a partir de la posición del tiro (sin dato de origen): no se usa
    ...(!estimated && xh !== undefined && xa !== undefined && xh + xa > 0 ? { hxg: xh, axg: xa } : {}),
    hs: n(home.total_shots), as: n(away.total_shots), hst: n(home.shots_on_target), ast: n(away.shots_on_target), hc: n(home.corner_kicks), ac: n(away.corner_kicks),
    hf: n(home.fouls), af: n(away.fouls), hy: n(home.yellow_cards), ay: n(away.yellow_cards), hr: n(home.red_cards) ?? 0, ar: n(away.red_cards) ?? 0,
  };
}

/** Estadísticas de los partidos pedidos. Los que aún no las tienen se reintentan como mucho cada 2 h. */
export async function bsdStats(events: BsdEvent[], key: string): Promise<Map<number, CoUkRow>> {
  const store = readJsonFile<Record<string, StatRow>>(STORE, {});
  let calls = 0, failed: Error | undefined;
  for (const e of events) {
    const prev = store[e.id];
    const ageH = prev ? (Date.now() - new Date(prev.at).getTime()) / 3600e3 : Infinity;
    const sinceH = (Date.now() - new Date(e.event_date).getTime()) / 3600e3;
    // Completo: no cambia. Sin xG o sin datos: se reintenta durante los 3 días siguientes al partido
    if (prev && (prev.row.hxg !== undefined || sinceH > 72 || ageH < 2)) continue;
    if (calls >= MAX_PER_RUN) break;
    calls++;
    try {
      const r = await fetch(`${BASE}/events/${e.id}/stats/`, { headers: auth(key) });
      if (!r.ok) throw new Error(`estadísticas: HTTP ${r.status}`);
      const b = (await r.json()) as { xg_estimated?: boolean; stats?: { home?: Side; away?: Side } | null };
      store[e.id] = { at: new Date().toISOString(), row: bsdStatRow(b.stats?.home, b.stats?.away, !!b.xg_estimated) ?? {} };
      await sleep(60);
    } catch (x) { failed = x as Error; break; }
  }
  if (calls) {
    const old = Date.now() - 330 * 86400e3;
    for (const [id, s] of Object.entries(store)) if (new Date(s.at).getTime() < old) delete store[id];
    writeJsonFile(STORE, store);
  }
  if (failed && !Object.keys(store).length) throw failed;
  const out = new Map<number, CoUkRow>();
  for (const e of events) {
    const s = store[e.id];
    if (s && s.row.hs !== undefined) out.set(e.id, { div: 'BSD', date: e.event_date.slice(0, 10), home: e.home_team, away: e.away_team, ...s.row });
  }
  return out;
}

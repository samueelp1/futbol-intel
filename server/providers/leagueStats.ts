// Estadísticas de temporada de cada jugador desde las webs oficiales de LaLiga (laliga.com) y la Serie A
// (legaseriea.it). Son las API que usan las propias webs para sus tablas de estadísticas (datos Opta): no están
// documentadas, así que si cambian o fallan se usa la última copia guardada y se avisa (nunca se inventan datos).
import type { Position } from '../../src/types';
import { cachedJson } from '../util';

/** Totales de la temporada de un jugador en su liga. */
export interface LeagueTotals {
  /** Identificador del jugador en la web oficial */
  srcId: string;
  name: string;
  aliases: string[];
  /** Equipo ACTUAL según la web (puede ser de otra liga si se fue traspasado) */
  team: string;
  position: Position;
  games: number;
  starts: number;
  subsOn: number;
  minutes: number;
  goals: number;
  assists: number;
  yellow: number;
  red: number;
  /** Tiros totales con bloqueados (a puerta + fuera + bloqueados), como cuentan las casas */
  shots: number;
  sot: number;
  fouls: number;
  xg?: number;
  penaltyGoals: number;
}

export interface LeagueSeason {
  rows: LeagueTotals[];
  /** Partidos jugados por cada equipo según la propia web (detecta cuándo ha incorporado una jornada nueva) */
  teamGames: Map<string, number>;
  fetchedAt: string;
  stale: boolean;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** Pide una página; si la web falla, usa la última copia guardada (hasta un año) y lo marca como «stale». */
async function page<T>(source: string, url: string, headers: Record<string, string>, ttlMin: number, force: boolean, suffix: string) {
  try {
    return { ...(await cachedJson<T>(source, url, headers, ttlMin, force, undefined, false, suffix)), stale: false };
  } catch (e) {
    try { return { ...(await cachedJson<T>(source, url, headers, 365 * 1440, false, undefined, false, suffix)), stale: true }; } catch { throw e; }
  }
}

// ---------------------------------------------------------------- LaLiga ----------------------------------------------------------------
// Clave pública que la propia web laliga.com incluye en sus peticiones (no es una clave privada del usuario).
// Se puede sustituir con LALIGA_WEB_KEY en .env si la web la cambia.
const LALIGA_WEB_KEY = process.env.LALIGA_WEB_KEY || 'c13c3a8e2f6b46da9c5c425cf61fab3e';
const LL_HEADERS = { 'User-Agent': UA, Accept: 'application/json', Origin: 'https://www.laliga.com', Referer: 'https://www.laliga.com/' };
const LL_POS: Record<string, Position> = { portero: 'GK', defensa: 'DF', centrocampista: 'MF', delantero: 'FW' };

interface LlPlayer {
  id: number; name: string; nickname?: string; position?: { slug?: string };
  team?: { nickname?: string; name?: string };
  stats: { name: string; stat: number }[];
}

export async function laligaSeason(season: number, ttlMin: number, force: boolean): Promise<LeagueSeason> {
  const rows: LeagueTotals[] = [];
  const tg = new Map<string, Map<number, number>>();
  let fetchedAt = '', stale = false;
  for (let offset = 0, total = Infinity; offset < total && offset < 2000; offset += 100) {
    const url = `https://apim.laliga.com/public-service/api/v1/subscriptions/laliga-easports-${season}/players/stats?limit=100&offset=${offset}&orderField=name&orderType=ASC&contentLanguage=es&subscription-key=${LALIGA_WEB_KEY}`;
    const r = await page<{ total?: number; player_stats?: LlPlayer[] }>('laliga.com (estadísticas)', url, LL_HEADERS, ttlMin, force, `o${offset}`);
    const list = r.data.player_stats;
    if (!Array.isArray(list)) throw new Error('laliga.com ha cambiado el formato de sus estadísticas');
    total = r.data.total ?? 0;
    stale ||= r.stale;
    if (!fetchedAt || r.fetchedAt < fetchedAt) fetchedAt = r.fetchedAt;
    for (const p of list) {
      const s = new Map(p.stats.map((x) => [x.name, x.stat]));
      const g = (k: string) => Number(s.get(k) ?? 0);
      const team = p.team?.nickname || p.team?.name || '';
      if (!team || !p.position?.slug) continue;
      const tgp = g('team_games_played');
      if (tgp) { const m = tg.get(team) ?? new Map<number, number>(); m.set(tgp, (m.get(tgp) ?? 0) + 1); tg.set(team, m); }
      rows.push({
        srcId: String(p.id), name: p.nickname || p.name, aliases: [p.name, p.nickname ?? ''].filter(Boolean), team, position: LL_POS[p.position.slug] ?? 'MF',
        games: g('games_played'), starts: g('starts'), subsOn: g('substitute_on'), minutes: g('time_played'),
        goals: g('goals'), assists: g('goal_assists'), yellow: g('yellow_cards'), red: g('total_red_cards'),
        shots: g('shots_on_target_inc_goals') + g('shots_off_target_inc_woodwork') + g('blocked_shots'), sot: g('shots_on_target_inc_goals'),
        fouls: g('total_fouls_conceded'), penaltyGoals: g('penalty_goals'),
      });
    }
    if (list.length < 100) break;
  }
  if (!rows.length) throw new Error('laliga.com no ha devuelto jugadores');
  // Partidos del equipo: el valor más repetido de «team_games_played» entre sus jugadores
  const teamGames = new Map([...tg].map(([t, m]) => [t, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
  return { rows, teamGames, fetchedAt, stale };
}

// --------------------------------------------------------------- Serie A ---------------------------------------------------------------
const SA_HEADERS = { 'User-Agent': UA, Accept: 'application/json', Origin: 'https://www.legaseriea.it', Referer: 'https://www.legaseriea.it/' };
const SA_API = 'https://api-sdp.legaseriea.it/v1/serie-a/football';
const SA_COMP = 'serie-a%3A%3AFootball_Competition%3A%3Aec93b94f74294dc98ab5bcfd67fc0d88';
const SA_POS: Record<string, Position> = { Goalkeeper: 'GK', Defender: 'DF', Midfielder: 'MF', Forward: 'FW' };

interface SaStat { statsId: string; statsValue: number | null }
interface SaPlayer {
  playerId: string; shortName?: string; shirtName?: string; displayName?: string; mediaFirstName?: string; mediaLastName?: string; roleLabel?: string;
  team?: { shortName?: string; officialName?: string; mediaName?: string };
  stats: SaStat[];
}
interface SaTeam { shortName?: string; officialName?: string; mediaName?: string; stats: SaStat[] }

export async function serieASeason(season: number, ttlMin: number, force: boolean): Promise<LeagueSeason> {
  const seasons = await page<{ seasons?: { seasonId: string; seasonName: string }[] }>('legaseriea.it (temporadas)', `${SA_API}/competitions/${SA_COMP}/seasons?locale=it-IT`, SA_HEADERS, 7 * 1440, force, '');
  const sid = seasons.data.seasons?.find((s) => s.seasonName === `${season}/${season + 1}`)?.seasonId;
  if (!sid) throw new Error(`legaseriea.it no tiene la temporada ${season}/${season + 1}`);
  const base = `${SA_API}/seasons/${encodeURIComponent(sid)}`;
  const rows: LeagueTotals[] = [];
  let fetchedAt = '', stale = false;
  for (let pg = 1, pages = 1; pg <= pages && pg <= 20; pg++) {
    const url = `${base}/stats/players?category=General&pageNumElement=100&page=${pg}&orderBy=games-played&direction=desc&locale=it-IT`;
    const r = await page<{ players?: SaPlayer[]; pagination?: { totalPages?: number } }>('legaseriea.it (estadísticas)', url, SA_HEADERS, ttlMin, force, `p${pg}`);
    if (!Array.isArray(r.data.players)) throw new Error('legaseriea.it ha cambiado el formato de sus estadísticas');
    pages = r.data.pagination?.totalPages ?? 1;
    stale ||= r.stale;
    if (!fetchedAt || r.fetchedAt < fetchedAt) fetchedAt = r.fetchedAt;
    for (const p of r.data.players) {
      const s = new Map(p.stats.map((x) => [x.statsId, x.statsValue]));
      const g = (...ks: string[]) => { for (const k of ks) { const v = s.get(k); if (v !== undefined && v !== null) return Number(v); } return 0; };
      const team = p.team?.shortName || p.team?.mediaName || p.team?.officialName || '';
      if (!team || !s.has('Time Played') && !s.has('minutes-played')) continue;
      const first = (p.mediaFirstName ?? '').split(' ')[0];
      const last = p.mediaLastName ?? p.displayName ?? '';
      const name = p.shortName || p.shirtName || `${first} ${last}`.trim();
      const sot = g('Shots On Target ( inc goals )', 'on-target-scoring-attempts');
      rows.push({
        srcId: p.playerId.split('::').pop() ?? p.playerId, name, aliases: [`${p.mediaFirstName ?? ''} ${p.mediaLastName ?? ''}`.trim(), `${first} ${last}`.trim(), p.displayName ?? ''].filter(Boolean),
        team, position: SA_POS[p.roleLabel ?? ''] ?? 'MF',
        games: g('Games Played', 'games-played'), starts: g('Starts'), subsOn: g('Substitute On'), minutes: g('Time Played', 'minutes-played'),
        goals: g('Goals', 'goals'), assists: g('Goal Assists'), yellow: g('Yellow Cards', 'yellow-cards'), red: g('red-cards', 'Total Red Cards'),
        shots: sot + g('Shots Off Target (inc woodwork)') + g('Blocked Shots'), sot,
        fouls: g('Total Fouls Conceded', 'fouls-committed'), xg: s.has('expectedGoals') || s.has('Xg') ? g('expectedGoals', 'Xg') : undefined, penaltyGoals: g('Penalty Goals'),
      });
    }
  }
  if (!rows.length) throw new Error('legaseriea.it no ha devuelto jugadores');
  // Partidos jugados por equipo: tabla de equipos de la propia web
  const teamGames = new Map<string, number>();
  const t = await page<{ teams?: SaTeam[] }>('legaseriea.it (equipos)', `${base}/stats/teams?page=1&category=General&locale=it-IT`, SA_HEADERS, ttlMin, force, 'teams');
  for (const x of t.data.teams ?? []) {
    const name = x.shortName || x.mediaName || x.officialName;
    const gp = x.stats.find((s) => s.statsId === 'games-played' || s.statsId === 'Games Played')?.statsValue;
    if (name && gp) teamGames.set(name, Number(gp));
  }
  stale ||= t.stale;
  return { rows, teamGames, fetchedAt, stale };
}

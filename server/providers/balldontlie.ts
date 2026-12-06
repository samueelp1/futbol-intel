// balldontlie — NBA: equipos y partidos (resultado y puntos por cuarto). Plan gratuito: 5 peticiones/minuto.
// Las estadísticas de jugadores, lesiones y clasificación son de pago: la clasificación se calcula con los partidos.
import { cacheFresh, cachedJson, sleep } from '../util';

const BASE = 'https://api.balldontlie.io/v1';
let last = 0;

/** 5 peticiones/minuto: deja al menos 12,5 s entre peticiones reales (las de caché no esperan). */
async function throttle() {
  const wait = last + 12500 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
}

async function get<T>(q: string, key: string, ttl: number, force: boolean) {
  const url = `${BASE}${q}`;
  if (force || !cacheFresh(url, ttl)) await throttle();
  return cachedJson<T>('balldontlie', url, { Authorization: key }, ttl, force);
}

export interface BdlTeam { id: number; conference: string; division: string; city: string; name: string; full_name: string; abbreviation: string }
export interface BdlGame {
  id: number;
  date: string;
  datetime: string | null;
  season: number;
  status: string;
  status_state?: string;
  postseason: boolean;
  postponed?: boolean;
  home_team_score: number;
  visitor_team_score: number;
  home_team: BdlTeam;
  visitor_team: BdlTeam;
}

/** Temporada NBA en curso: la 2026/27 es la «2026» (empieza en octubre). */
export const nbaSeason = (d = new Date()) => (d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);

export const bdlTeams = (key: string) => get<{ data: BdlTeam[] }>('/teams', key, 7 * 1440, false);

/** Partidos entre dos fechas (aaaa-mm-dd), todas las páginas. Caché 30 min por página. */
export async function bdlGames(key: string, season: number, from: string, to: string, force: boolean): Promise<{ games: BdlGame[]; fetchedAt: string }> {
  const games: BdlGame[] = [];
  let cursor: number | undefined;
  let fetchedAt = new Date().toISOString();
  for (let page = 0; page < 30; page++) {
    const q = `/games?seasons[]=${season}&start_date=${from}&end_date=${to}&per_page=100${cursor ? `&cursor=${cursor}` : ''}`;
    const r = await get<{ data: BdlGame[]; meta?: { next_cursor?: number } }>(q, key, 30, force);
    games.push(...r.data.data);
    fetchedAt = r.fetchedAt;
    cursor = r.data.meta?.next_cursor;
    if (!cursor) break;
  }
  return { games, fetchedAt };
}

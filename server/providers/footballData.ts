// football-data.org v4 — calendario, resultados, clasificaciones y árbitros.
// Plan gratuito: PL, PD, BL1, SA, FL1 y CL (EL requiere plan de pago). Límite: 10 peticiones/minuto.
import { cacheFresh, cachedJson, sleep } from '../util';

const BASE = 'https://api.football-data.org/v4';
const recent: number[] = [];
/** Cuota real que informa la API en cada respuesta (X-Requests-Available-Minute / X-RequestCounter-Reset). */
let blockedUntil = 0;
/** Competiciones fuera del plan (HTTP 403): no se vuelven a pedir durante 6 h para no gastar cuota. */
const restricted = new Map<string, number>();

async function throttle() {
  // 1) Lo que diga la propia API: si no quedan peticiones este minuto, esperar al reinicio del contador
  if (Date.now() < blockedUntil) await sleep(blockedUntil - Date.now());
  // 2) Respaldo local: máx. 9 peticiones por minuto deslizante
  const now = Date.now();
  while (recent.length && now - recent[0] > 60e3) recent.shift();
  if (recent.length >= 9) await sleep(60e3 - (now - recent[0]) + 250);
  recent.push(Date.now());
}

/** Peticiones disponibles en el minuto actual según la última respuesta. */
export const fdQuota: { availableMinute?: number; at?: string } = {};

function readQuota(h: Headers) {
  const available = h.get('x-requests-available-minute');
  if (available !== null) Object.assign(fdQuota, { availableMinute: Number(available), at: new Date().toISOString() });
  const reset = Number(h.get('x-requestcounter-reset'));
  if (available !== null && Number(available) <= 0 && reset > 0) blockedUntil = Date.now() + (reset + 1) * 1000;
}

export interface FdTeam { id: number; name: string; shortName?: string; tla?: string; crest?: string }
export interface FdMatch {
  id: number;
  utcDate: string;
  status: string;
  matchday?: number;
  stage?: string;
  competition: { code: string; name: string };
  homeTeam: FdTeam;
  awayTeam: FdTeam;
  score: { fullTime: { home: number | null; away: number | null }; halfTime: { home: number | null; away: number | null }; /** Solo si hubo prórroga o penaltis: goles a los 90 minutos (lo que liquida las apuestas) */ regularTime?: { home: number | null; away: number | null } };
  referees?: { name: string; type: string }[];
}
export interface FdStandingRow { position: number; team: FdTeam; playedGames: number; points: number; goalDifference: number; goalsFor?: number; goalsAgainst?: number }

async function get<T>(pathQ: string, key: string, ttl: number, force: boolean) {
  const url = `${BASE}${pathQ}`;
  const until = restricted.get(pathQ) ?? 0;
  if (Date.now() < until) throw Object.assign(new Error('HTTP 403: competición no incluida en tu plan (no se vuelve a consultar durante 6 h)'), { status: 403 });
  // Solo se limita la velocidad si la petición no está en caché
  // Forzar solo si los datos tienen antigüedad mínima: partidos 5 min, clasificaciones 60 min
  const doForce = force && !cacheFresh(url, ttl >= 360 ? 60 : 5);
  if (doForce || !cacheFresh(url, ttl)) await throttle();
  try {
    return await cachedJson<T>('football-data.org', url, { 'X-Auth-Token': key }, ttl, doForce, readQuota);
  } catch (e) {
    if ((e as { status?: number }).status === 403) restricted.set(pathQ, Date.now() + 6 * 3600e3);
    throw e;
  }
}

/** Todos los partidos de la temporada en curso (una sola petición); el filtrado por fechas se hace en el servidor. */
export async function fdCompetitionMatches(code: string, key: string, force: boolean) {
  return get<{ matches: FdMatch[] }>(`/competitions/${code}/matches`, key, 30, force);
}

export async function fdStandings(code: string, key: string, force: boolean) {
  return get<{ standings: { type: string; table: FdStandingRow[] }[] }>(`/competitions/${code}/standings`, key, 360, force);
}

// ---------- Enfrentamientos directos ----------
export interface FdH2H { aggregates?: { numberOfMatches: number; totalGoals: number }; matches: FdMatch[] }
/** Últimos enfrentamientos entre los dos equipos de un partido (todas las competiciones). Caché 24 h. */
export async function fdHead2Head(matchId: number, key: string, limit = 5) {
  return get<FdH2H>(`/matches/${matchId}/head2head?limit=${limit}`, key, 1440, false);
}

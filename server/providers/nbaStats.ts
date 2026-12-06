// nba.com (stats.nba.com): registro jugador-partido de toda la temporada en UNA petición, sin clave.
// Es la misma API que usa la web oficial nba.com/stats para sus tablas. No está documentada: si cambia o
// bloquea, se usan los últimos datos guardados y se avisa (nunca se inventan).
import { cachedJson } from '../util';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://www.nba.com/',
  Origin: 'https://www.nba.com',
  'x-nba-stats-origin': 'stats',
  'x-nba-stats-token': 'true',
};

interface ResultSet { headers: string[]; rowSet: (string | number | null)[][] }

export interface NbaStatRow {
  playerId: string;
  name: string;
  teamAbbr: string;
  teamName: string;
  date: string; // AAAA-MM-DD (fecha local de EE. UU.)
  matchup: string; // "LAL vs. BOS" (en casa) o "LAL @ BOS" (fuera)
  min: number;
  pts: number;
  reb: number;
  ast: number;
  fg3m: number;
}

/** "2026-27" a partir del año de inicio de la temporada. */
export const nbaSeasonString = (season: number) => `${season}-${String((season + 1) % 100).padStart(2, '0')}`;

/**
 * Registros jugador-partido de la temporada (fase regular y, de abril a junio, también play-in y playoffs).
 * ttlMin: antigüedad máxima de la copia guardada. Si nba.com falla, se devuelve la última copia (stale = true).
 */
export async function nbaPlayerLogs(season: number, ttlMin: number, force: boolean, now = new Date()) {
  const types = ['Regular Season'];
  const m = now.getUTCMonth() + 1;
  if (m >= 4 && m <= 7) types.push('PlayIn', 'Playoffs');
  const rows: NbaStatRow[] = [];
  let fetchedAt = '', stale = false;
  for (const t of types) {
    // Los parámetros que cambian van al principio de la URL (la caché usa el inicio de la URL como nombre)
    const url = `https://stats.nba.com/stats/leaguegamelog?SeasonType=${encodeURIComponent(t)}&Season=${nbaSeasonString(season)}&PlayerOrTeam=P&LeagueID=00&Counter=0&Direction=DESC&Sorter=DATE`;
    let r: { data: { resultSets: ResultSet[] }; fetchedAt: string };
    try {
      r = await cachedJson<{ resultSets: ResultSet[] }>('nba.com (stats)', url, HEADERS, ttlMin, force);
    } catch (e) {
      // Sin conexión o bloqueo: última copia guardada, tenga la antigüedad que tenga
      try { r = await cachedJson<{ resultSets: ResultSet[] }>('nba.com (stats)', url, HEADERS, 365 * 1440, false); stale = true; } catch { if (t === 'Regular Season') throw e; continue; }
    }
    const rs = r.data.resultSets?.[0];
    if (!rs) continue;
    const ix = (h: string) => rs.headers.indexOf(h);
    const I = { pid: ix('PLAYER_ID'), name: ix('PLAYER_NAME'), abbr: ix('TEAM_ABBREVIATION'), team: ix('TEAM_NAME'), date: ix('GAME_DATE'), mu: ix('MATCHUP'), min: ix('MIN'), pts: ix('PTS'), reb: ix('REB'), ast: ix('AST'), fg3m: ix('FG3M') };
    if (Object.values(I).some((v) => v < 0)) throw new Error('nba.com ha cambiado el formato de leaguegamelog');
    const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
    for (const x of rs.rowSet) {
      rows.push({
        playerId: String(x[I.pid]), name: String(x[I.name]), teamAbbr: String(x[I.abbr]), teamName: String(x[I.team]),
        date: String(x[I.date]).slice(0, 10), matchup: String(x[I.mu]),
        min: num(x[I.min]), pts: num(x[I.pts]), reb: num(x[I.reb]), ast: num(x[I.ast]), fg3m: num(x[I.fg3m]),
      });
    }
    if (!fetchedAt || r.fetchedAt < fetchedAt) fetchedAt = r.fetchedAt;
  }
  return { rows, fetchedAt, stale };
}

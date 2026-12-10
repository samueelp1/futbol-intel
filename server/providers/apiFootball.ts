// API-Football v3 (api-sports.io) — lesiones, alineaciones confirmadas y estadísticas de jugadores.
// Plan gratuito: 100 peticiones/día. Comprueba en tu panel qué temporadas cubre tu plan.
import { cacheFresh, cachedJson, readJsonFile, writeJsonFile } from '../util';

const BASE = 'https://v3.football.api-sports.io';
export const AF_LEAGUES: Record<string, number> = { PL: 39, PD: 140, BL1: 78, SA: 135, FL1: 61, CL: 2, EL: 3, CDR: 143, NOR: 103, PPL: 94, DED: 88, TSL: 203 };

interface AfResp<T> { response: T[]; errors?: unknown }

export interface AfFixture {
  fixture: { id: number; date: string; referee: string | null; status: { short: string } };
  league: { id: number; season: number; country?: string; name?: string; round?: string };
  goals?: { home: number | null; away: number | null };
  /** Marcador a los 90 min (sin prórroga ni penaltis) */
  score?: { fulltime?: { home: number | null; away: number | null } };
  teams: { home: { id: number; name: string }; away: { id: number; name: string } };
}
export interface AfInjury {
  player: { id: number; name: string; type: string; reason: string };
  team: { id: number; name: string };
  fixture: { id: number; date: string };
  league: { id: number };
}
export interface AfLineup {
  team: { id: number; name: string };
  formation: string;
  startXI: { player: { id: number; name: string; number?: number | null; pos: string; grid?: string | null } }[];
}
export interface AfPlayerStat {
  player: { id: number; name: string };
  statistics: {
    team: { id: number; name: string };
    games: { appearences: number | null; lineups: number | null; minutes: number | null; position: string | null };
    shots: { total: number | null; on: number | null };
    goals: { total: number | null; assists: number | null; saves: number | null; conceded: number | null };
    passes: { key: number | null };
    tackles: { total: number | null; interceptions: number | null };
    duels: { total: number | null; won: number | null };
    fouls: { committed: number | null };
    cards: { yellow: number | null; red: number | null };
    penalty: { scored: number | null; missed: number | null };
  }[];
}

function checkErrors<T>(r: { data: AfResp<T>; fetchedAt: string }) {
  const e = r.data.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e as object).length)) throw new Error(`API-Football: ${JSON.stringify(e).slice(0, 200)}`);
  return r;
}

/** Cuota diaria según las cabeceras de la última respuesta (plan gratuito: 100/día). */
/** Peticiones restantes hoy (se guarda en disco: en GitHub cada ejecución empieza de cero). El cupo se renueva a las 00:00 UTC. */
const savedAf = readJsonFile<{ remaining?: number; limit?: number; at?: string }>('quota-af.json', {});
export const afQuota: { remaining?: number; limit?: number; at?: string } = savedAf.at?.slice(0, 10) === new Date().toISOString().slice(0, 10) ? savedAf : {};
/** Por debajo de este número de peticiones restantes solo se piden alineaciones (lo más valioso). */
export const AF_RESERVE = 8;

function readQuota(h: Headers) {
  const rem = h.get('x-ratelimit-requests-remaining');
  if (rem !== null) {
    Object.assign(afQuota, { remaining: Number(rem), limit: Number(h.get('x-ratelimit-requests-limit') ?? 100), at: new Date().toISOString() });
    writeJsonFile('quota-af.json', afQuota);
  }
}

/**
 * ttl: validez normal de la caché (min). minForce: antigüedad mínima para que una actualización forzada vuelva a
 * pedir el dato. Si la cuota diaria está casi agotada, se usa la caché aunque esté caducada (si existe).
 */
const get = <T>(q: string, key: string, ttl: number, force: boolean, minForce = 30, essential = false) => {
  const url = `${BASE}${q}`;
  const lowQuota = afQuota.remaining !== undefined && afQuota.remaining <= AF_RESERVE && !essential;
  const effTtl = lowQuota && cacheFresh(url, 7 * 1440) ? 7 * 1440 : ttl;
  return cachedJson<AfResp<T>>('API-Football', url, { 'x-apisports-key': key }, effTtl, force && !lowQuota && !cacheFresh(url, minForce), readQuota).then(checkErrors);
};

// Calendario por fecha: solo sirve para cruzar identificadores y contrastar horarios → caché larga (12 h)
export const afFixturesByDate = (date: string, key: string, force: boolean) => get<AfFixture>(`/fixtures?date=${date}`, key, 720, force, 60);
// Lesiones: 3 h de caché; forzado como mucho cada 30 min
export const afInjuriesByDate = (date: string, key: string, force: boolean) => get<AfInjury>(`/injuries?date=${date}`, key, 180, force, 30);
// Alineaciones: 10 min de caché; forzado cada 3 min; se piden aunque la cuota esté baja
export const afLineups = (fixtureId: number, key: string, force: boolean) => get<AfLineup>(`/fixtures/lineups?fixture=${fixtureId}`, key, 10, force, 2, true);
export const afTopScorers = (league: number, season: number, key: string, force: boolean) => get<AfPlayerStat>(`/players/topscorers?league=${league}&season=${season}`, key, 720, force, 720);

// ---------- Cuotas (bet365 y bwin) ----------
export interface AfOddsResp {
  fixture: { id: number };
  update: string;
  bookmakers: { id: number; name: string; bets: { id: number; name: string; values: { value: string; odd: string }[] }[] }[];
}
/** Casas que se toman de API-Football (ids de /odds/bookmakers). */
export const AF_BOOKS: Record<number, string> = { 8: 'Bet365', 6: 'Bwin' };

/**
 * Cuotas prepartido de un partido (API-Football las actualiza cada ~3 h). Caché 6 h; un «Actualizar» forzado las
 * vuelve a pedir si tienen más de 60 min. No esenciales: con la cuota diaria baja se reutiliza la caché.
 */
export const afOdds = (fixtureId: number, key: string, force: boolean) => get<AfOddsResp>(`/odds?fixture=${fixtureId}`, key, 360, force, 60);
/** ¿Hay cuotas guardadas de este partido con menos de `min` minutos? (para no gastar peticiones) */
export const afOddsFresh = (fixtureId: number, min: number) => cacheFresh(`${BASE}/odds?fixture=${fixtureId}`, min);

/**
 * Traduce las apuestas de API-Football a nuestros identificadores de selección. `scorer` resuelve el nombre de un
 * goleador a nuestro id de jugador (o undefined si no hay coincidencia segura).
 */
export function afOddsToSelections(resp: AfOddsResp, scorer: (name: string) => string | undefined): { selectionId: string; price: number; bookmaker: string; at: string }[] {
  const out: { selectionId: string; price: number; bookmaker: string; at: string }[] = [];
  const HALF = new Set([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5]);
  const ou = (v: string) => { const m = /^(Over|Under) (\d+(?:\.\d+)?)$/.exec(v); return m && HALF.has(Number(m[2])) ? { side: m[1] === 'Over' ? 'O' : 'U', line: Number(m[2]) } : null; };
  for (const bk of resp.bookmakers) {
    const book = AF_BOOKS[bk.id];
    if (!book) continue;
    const push = (selectionId: string, odd: string) => { const p = Number(odd); if (p > 1) out.push({ selectionId, price: p, bookmaker: book, at: resp.update }); };
    for (const bet of bk.bets) {
      for (const v of bet.values) {
        switch (bet.id) {
          case 1: { const k = { Home: 'H', Draw: 'D', Away: 'A' }[v.value]; if (k) push(`1X2:${k}`, v.odd); break; }
          case 2: { const k = { Home: 'H', Away: 'A' }[v.value]; if (k) push(`DNB:${k}`, v.odd); break; }
          case 12: { const k = { 'Home/Draw': '1X', 'Home/Away': '12', 'Draw/Away': 'X2' }[v.value]; if (k) push(`DC:${k}`, v.odd); break; }
          case 8: { const k = { Yes: 'Y', No: 'N' }[v.value]; if (k) push(`BTTS:${k}`, v.odd); break; }
          case 5: { const x = ou(v.value); if (x && x.line <= 4.5) push(`OU:${x.line}:${x.side}`, v.odd); break; }
          case 6: { const x = ou(v.value); if (x && x.line <= 1.5) push(`1H:${x.line}:${x.side}`, v.odd); break; }
          case 26: { const x = ou(v.value); if (x && x.line <= 1.5) push(`2H:${x.line}:${x.side}`, v.odd); break; }
          case 16: { const x = ou(v.value); if (x && x.line <= 2.5) push(`TT:H:${x.line}:${x.side}`, v.odd); break; }
          case 17: { const x = ou(v.value); if (x && x.line <= 2.5) push(`TT:A:${x.line}:${x.side}`, v.odd); break; }
          case 45: { const x = ou(v.value); if (x) push(`CRN:${x.line}:${x.side}`, v.odd); break; }
          case 57: { const x = ou(v.value); if (x) push(`CRT:H:${x.line}:${x.side}`, v.odd); break; }
          case 58: { const x = ou(v.value); if (x) push(`CRT:A:${x.line}:${x.side}`, v.odd); break; }
          case 80: { const x = ou(v.value); if (x) push(`CRD:${x.line}:${x.side}`, v.odd); break; }
          case 82: { const x = ou(v.value); if (x) push(`CRT2:H:${x.line}:${x.side}`, v.odd); break; }
          case 83: { const x = ou(v.value); if (x) push(`CRT2:A:${x.line}:${x.side}`, v.odd); break; }
          case 4: {
            // Hándicap asiático: API-Football da la línea del local para ambos lados ("Home -1.5" / "Away -1.5")
            const m = /^(Home|Away) ([+-]?\d+(?:\.\d+)?)$/.exec(v.value);
            const L = m ? Number(m[2]) : NaN;
            if (m && [-1.5, -0.5, 0.5, 1.5].includes(L)) push(`AH:${L}:${m[1] === 'Home' ? 'H' : 'A'}`, v.odd);
            break;
          }
          case 92: { const pid = scorer(v.value); if (pid) push(`PG:${pid}`, v.odd); break; }
        }
      }
    }
  }
  return out;
}

// The Odds API v4 — cuotas 1X2 (h2h), totales y hándicaps de varias casas.
// Plan gratuito: 500 créditos/mes; cada llamada cuesta (nº mercados × nº regiones).
import { isSecondary, type CompetitionId } from '../../src/types';
import { cacheFetchedAt, cacheFresh, cachedJson, readJsonFile, writeJsonFile } from '../util';

const BASE = 'https://api.the-odds-api.com/v4';
export const ODDS_SPORTS: Record<string, string> = {
  PL: 'soccer_epl', PD: 'soccer_spain_la_liga', BL1: 'soccer_germany_bundesliga', SA: 'soccer_italy_serie_a',
  FL1: 'soccer_france_ligue_one', CL: 'soccer_uefa_champs_league', EL: 'soccer_uefa_europa_league', CDR: 'soccer_spain_copa_del_rey', NBA: 'basketball_nba',
  NOR: 'soccer_norway_eliteserien', PPL: 'soccer_portugal_primeira_liga', DED: 'soccer_netherlands_eredivisie', TSL: 'soccer_turkey_super_league',
};

export interface OaOutcome { name: string; price: number; point?: number }
export interface OaEvent {
  id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  bookmakers: { key: string; title: string; last_update: string; markets: { key: string; outcomes: OaOutcome[] }[] }[];
}

const MARKETS = 'h2h,totals,spreads';
/**
 * Fútbol: solo 1X2 (1 crédito por región). Winamax solo publica el 1X2, así que goles y hándicaps gastaban 2 de cada
 * 3 créditos sin poder jugarse; esos mercados salen ahora gratis de bet365/bwin (football-data.co.uk y API-Football).
 * NBA: 1X2, totales y hándicaps (se descarga como mucho una vez al día).
 */
const marketsFor = (comp: string) => (comp === 'NBA' ? MARKETS : 'h2h');
/** Créditos que cuesta pedir las cuotas de una competición (nº mercados × nº regiones). */
export const oddsCostPerComp = (regions: string, comp?: string) => marketsFor(comp ?? 'PL').split(',').length * regions.split(',').length;

/** Créditos restantes del mes (cabecera x-requests-remaining). Se guarda en disco para sobrevivir a reinicios. */
export const oddsQuota: { remaining?: number; used?: number; at?: string } = readJsonFile('quota-odds.json', {});

const urlFor = (comp: string, key: string, regions: string, markets = marketsFor(comp)) =>
  `${BASE}/sports/${ODDS_SPORTS[comp]}/odds?apiKey=${key}&regions=${regions}&markets=${markets}&oddsFormat=decimal&dateFormat=iso`;
/** Descarga antigua (1X2 + goles + hándicaps) de las ligas de fútbol: se usa mientras no haya una nueva de solo 1X2. */
const legacyUrl = (comp: string, key: string, regions: string) => (comp === 'NBA' || isSecondary(comp as CompetitionId) ? undefined : urlFor(comp, key, regions, MARKETS));

/** Antigüedad (min) de las cuotas guardadas de una competición, o undefined si nunca se han pedido. */
export function oddsCacheAgeMin(comp: string, key: string, regions: string): number | undefined {
  const legacy = legacyUrl(comp, key, regions);
  const at = cacheFetchedAt(urlFor(comp, key, regions)) ?? (legacy ? cacheFetchedAt(legacy) : undefined);
  return at ? (Date.now() - new Date(at).getTime()) / 60e3 : undefined;
}

/**
 * Las cuotas NUNCA se descargan de forma implícita (cada descarga gasta créditos del mes):
 *  - mode 'cache': se usan las guardadas, tengan la antigüedad que tengan; si no hay, null.
 *  - mode 'refresh': se descargan, salvo que las guardadas tengan menos de 15 minutos.
 */
export async function oaOdds(comp: string, key: string, regions: string, mode: 'cache' | 'refresh') {
  const url = urlFor(comp, key, regions);
  const has = cacheFresh(url, 365 * 1440);
  const legacy = legacyUrl(comp, key, regions);
  if (mode === 'cache' && !has) {
    // Sin descarga nueva: se reutiliza la antigua (si existe) sin gastar créditos
    if (legacy && cacheFresh(legacy, 365 * 1440)) return cachedJson<OaEvent[]>('The Odds API', legacy, {}, 365 * 1440, false);
    return null;
  }
  const force = mode === 'refresh' && !cacheFresh(url, 15);
  return cachedJson<OaEvent[]>('The Odds API', url, {}, 365 * 1440, force, (h) => {
    const rem = h.get('x-requests-remaining');
    if (rem !== null) {
      Object.assign(oddsQuota, { remaining: Number(rem), used: Number(h.get('x-requests-used') ?? 0), at: new Date().toISOString() });
      writeJsonFile('quota-odds.json', oddsQuota);
    }
  });
}

/**
 * Convierte los eventos en cotizaciones por selección. Para cada mercado se usa la casa con MENOR margen
 * que ofrezca el mercado completo: así la eliminación de margen se hace con precios de una misma casa.
 */
export function toSelections(ev: OaEvent): { selectionId: string; price: number; bookmaker: string; at: string; reference: boolean }[] {
  const out: { selectionId: string; price: number; bookmaker: string; at: string; reference: boolean }[] = [];
  const fams = new Map<string, { book: string; at: string; sel: { id: string; price: number }[] }[]>();
  for (const b of ev.bookmakers) {
    for (const m of b.markets) {
      const groups = new Map<string, { id: string; price: number }[]>();
      for (const o of m.outcomes) {
        let fam: string | undefined, id: string | undefined;
        if (m.key === 'h2h') {
          fam = '1X2';
          id = o.name === ev.home_team ? '1X2:H' : o.name === ev.away_team ? '1X2:A' : o.name === 'Draw' ? '1X2:D' : undefined;
        } else if (m.key === 'totals' && o.point !== undefined && o.point % 1 === 0.5 && o.point <= 4.5) {
          fam = `OU:${o.point}`;
          id = `OU:${o.point}:${o.name === 'Over' ? 'O' : 'U'}`;
        } else if (m.key === 'spreads' && o.point !== undefined && Math.abs(o.point % 1) === 0.5) {
          const homeLine = o.name === ev.home_team ? o.point : -o.point;
          if ([-1.5, -0.5, 0.5, 1.5].includes(homeLine)) {
            fam = `AH:${homeLine}`;
            id = `AH:${homeLine}:${o.name === ev.home_team ? 'H' : 'A'}`;
          }
        }
        if (fam && id) groups.set(fam, [...(groups.get(fam) ?? []), { id, price: o.price }]);
      }
      for (const [fam, sel] of groups) {
        const need = fam === '1X2' ? 3 : 2;
        if (sel.length === need) fams.set(fam, [...(fams.get(fam) ?? []), { book: b.title, at: b.last_update, sel }]);
      }
    }
  }
  // Todas las casas; la de menor margen en cada mercado queda marcada como REFERENCIA (de ella sale la
  // probabilidad justa). El resto sirve para comparar precios y calcular el valor en la casa que elija el usuario.
  for (const [, offers] of fams) {
    offers.sort((a, b) => a.sel.reduce((s, x) => s + 1 / x.price, 0) - b.sel.reduce((s, x) => s + 1 / x.price, 0));
    offers.forEach((o, i) => { for (const s of o.sel) out.push({ selectionId: s.id, price: s.price, bookmaker: o.book, at: o.at, reference: i === 0 }); });
  }
  return out;
}

// ---------- Cuotas de jugadores (endpoint por evento) ----------
export const NBA_PROP_MARKETS = ['player_points', 'player_rebounds', 'player_assists', 'player_threes'];
export interface OaPropOutcome { name: string; description?: string; price: number; point?: number }
export interface OaEventOdds { id: string; home_team: string; away_team: string; commence_time: string; bookmakers: { key: string; title: string; last_update: string; markets: { key: string; outcomes: OaPropOutcome[] }[] }[] }

const saveQuota = (h: Headers) => {
  const rem = h.get('x-requests-remaining');
  if (rem !== null) {
    Object.assign(oddsQuota, { remaining: Number(rem), used: Number(h.get('x-requests-used') ?? 0), at: new Date().toISOString() });
    writeJsonFile('quota-odds.json', oddsQuota);
  }
};

/** Resultados de los últimos 3 días (2 créditos por consulta). Se reutilizan 2 h. */
export interface OaScore { id: string; completed: boolean; commence_time: string; home_team: string; away_team: string; scores: { name: string; score: string }[] | null }
export const oaScores = (comp: string, key: string) =>
  cachedJson<OaScore[]>('The Odds API', `${BASE}/sports/${ODDS_SPORTS[comp]}/scores?apiKey=${key}&daysFrom=3&dateFormat=iso`, {}, 120, false, (h) => saveQuota(h));

/** Lista de eventos (gratis: no gasta créditos). */
export const oaEvents = (comp: string, key: string) =>
  cachedJson<{ id: string; home_team: string; away_team: string; commence_time: string }[]>('The Odds API', `${BASE}/sports/${ODDS_SPORTS[comp]}/events?apiKey=${key}&dateFormat=iso`, {}, 60, false);

/** Cuotas de jugadores de un evento. Cuesta 1 crédito por mercado con datos y región. Se reutilizan 15 min. */
export const oaEventProps = (comp: string, eventId: string, key: string, regions: string, markets: string[]) =>
  cachedJson<OaEventOdds>('The Odds API', `${BASE}/sports/${ODDS_SPORTS[comp]}/events/${eventId}/odds?apiKey=${key}&regions=${regions}&markets=${markets.join(',')}&oddsFormat=decimal&dateFormat=iso`, {}, 15, false, saveQuota);

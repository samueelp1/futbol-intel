// OddsPapi (plan gratuito: 250 consultas al mes, se reinicia el día 1 a las 00:00 UTC). Cuotas de Winamax (web
// española, la del usuario; si no trae un grupo de torneos, la francesa, con más margen) de resultado, hándicap, partes, tiros, ambos marcan, goles, goles por equipo, doble oportunidad, empate no válido y córneres, que The Odds API
// no da gratis para el fútbol.
//  · Cada descarga de cuotas cuesta 1 consulta por grupo de torneos (máx. 5 torneos y 1 casa por consulta).
//  · El catálogo oficial de mercados (/v4/markets, 1 consulta) se guarda 30 días: traduce los códigos numéricos a tipo
//    de mercado, línea y nombre de la opción. Ningún código se adivina.
//  · /v4/account es gratis: da las consultas gastadas del mes y con eso se reparte el presupuesto.
import type { CompetitionId } from '../../src/types';
import { cachedJson, isCached, readJsonFile, sleep, writeJsonFile } from '../util';

const BASE = 'https://api.oddspapi.io/v4';
/** Por orden de preferencia. Hasta el 12/12/2026 se usó la francesa, cuyas cuotas son más bajas (margen del 12-16 %). */
export const OP_BOOKMAKERS = ['winamax.es', 'winamax.fr'] as const;
type OpBook = (typeof OP_BOOKMAKERS)[number];
/** Web de Winamax de la que vienen las cuotas de un partido. */
export const opBook = (fx: OpFixture): OpBook | undefined => OP_BOOKMAKERS.find((b) => Object.keys(fx.bookmakerOdds?.[b]?.markets ?? {}).length);
const opMk = (fx: OpFixture) => fx.bookmakerOdds?.[opBook(fx) ?? OP_BOOKMAKERS[0]]?.markets ?? {};
/** Grupos de torneos por consulta (ids de Sportradar que usa OddsPapi) y su competición en nuestra app. */
export const OP_GROUPS: { name: string; tournaments: Partial<Record<number, CompetitionId>> }[] = [
  { name: '5 grandes ligas', tournaments: { 17: 'PL', 8: 'PD', 23: 'SA', 35: 'BL1', 34: 'FL1' } },
  { name: 'Champions y Europa League', tournaments: { 7: 'CL', 679: 'EL' } },
];
/** Consultas que se dejan sin gastar cada mes (catálogo de mercados y margen ante fallos). */
const RESERVE = 4;
/** Nunca se descargan cuotas más a menudo que esto, aunque sobre presupuesto. */
const MIN_INTERVAL_H = 4;

export interface OpMarket { marketId: number; marketName: string; marketType: string; period: string; handicap: number; playerProp: boolean; sportId: number; outcomes: { outcomeId: number; outcomeName: string }[] }
interface OpOutcome { players?: Record<string, { active?: boolean; price?: number; changedAt?: string }> }
export interface OpFixture {
  fixtureId: string; tournamentId: number; startTime: string; statusId?: number;
  participant1Name: string; participant2Name: string;
  bookmakerOdds?: Record<string, { markets?: Record<string, { marketActive?: boolean; outcomes?: Record<string, OpOutcome> }> }>;
}
export interface OpState { requestCount?: number; requestLimit?: number; checkedAt?: string; lastOddsAt?: string; lastError?: string;
  /** Web de Winamax usada en la última descarga de cada grupo y, si la española no traía nada, cuándo se comprobó */
  book?: Record<string, OpBook>; noEs?: Record<string, string> }

export const opState = (): OpState => readJsonFile<OpState>('quota-oddspapi.json', {});
const saveState = (s: OpState) => writeJsonFile('quota-oddspapi.json', s);

/** Consultas gastadas este mes (gratis). */
async function account(key: string): Promise<{ count: number; limit: number }> {
  const r = await fetch(`${BASE}/account?apiKey=${encodeURIComponent(key)}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`cuenta: HTTP ${r.status}`);
  const a = (await r.json()) as { subscriptions?: { is_active?: boolean; request_count?: number; request_limit?: number }[] };
  const s = a.subscriptions?.find((x) => x.is_active) ?? a.subscriptions?.[0];
  if (s?.request_count === undefined || s.request_limit === undefined) throw new Error('cuenta: sin contador de consultas');
  return { count: s.request_count, limit: s.request_limit };
}

/**
 * ¿Toca descargar cuotas? Reparte las consultas que quedan entre las horas que quedan de mes (cada descarga gasta una
 * por grupo), nunca más de una vez cada 4 h; entre las 8 y las 9 (hora de Madrid, antes de fijar la cartera) basta con
 * que la última descarga tenga más de 2 h.
 */
export function opShouldRefresh(now: Date, s: OpState, lastAt: string | undefined): { refresh: boolean; why: string } {
  const ageH = lastAt ? (now.getTime() - new Date(lastAt).getTime()) / 3600e3 : Infinity;
  if (s.requestCount === undefined || s.requestLimit === undefined) return { refresh: false, why: 'sin contador de la cuenta' };
  const left = s.requestLimit - s.requestCount - RESERVE;
  if (left < OP_GROUPS.length) return { refresh: false, why: `quedan ${s.requestLimit - s.requestCount} consultas este mes (reserva ${RESERVE})` };
  const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const hoursLeft = Math.max(1, (monthEnd - now.getTime()) / 3600e3);
  const interval = Math.max(MIN_INTERVAL_H, hoursLeft / Math.floor(left / OP_GROUPS.length));
  const madridH = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }).format(now));
  if (madridH === 8 && ageH >= 2) return { refresh: true, why: 'antes de fijar la cartera de las 9:00' };
  return ageH >= interval ? { refresh: true, why: `cada ${interval.toFixed(1)} h` } : { refresh: false, why: `próxima descarga en ${(interval - ageH).toFixed(1)} h` };
}

/** Catálogo oficial de mercados de fútbol (1 consulta; se guarda 30 días). */
export async function opMarkets(key: string): Promise<Map<number, OpMarket>> {
  const r = await cachedJson<OpMarket[]>('OddsPapi', `${BASE}/markets?apiKey=${encodeURIComponent(key)}`, { Accept: 'application/json' }, 30 * 1440);
  return new Map(r.data.filter((m) => m.sportId === 10).map((m) => [m.marketId, m]));
}

/** Cuotas de Winamax de «marca en cualquier momento» de un partido (nombre del jugador sin cambiar: «Apellido, Nombre»). */
export function opScorers(fx: OpFixture, markets: Map<number, OpMarket>): { name: string; price: number; at?: string }[] {
  const out: { name: string; price: number; at?: string }[] = [];
  for (const [mid, m] of Object.entries(opMk(fx))) {
    const d = markets.get(Number(mid));
    if (d?.marketType !== 'players-anytimegoalscorer' || d.period !== 'fulltime' || m.marketActive === false) continue;
    for (const o of Object.values(m.outcomes ?? {})) for (const p of Object.values(o.players ?? {})) {
      const name = (p as { playerName?: string | null }).playerName?.split(',').map((x) => x.trim()).reverse().join(' ');
      if (name && p.price && p.price > 1 && p.active !== false) out.push({ name, price: p.price, at: p.changedAt });
    }
  }
  return out;
}

/**
 * Listado de TODOS los mercados que llegan de Winamax, también los que no usamos (para decidir cuáles añadir).
 * No gasta consultas: sale del catálogo y de las cuotas ya guardados. Se escribe en server/data/winamaxMercados.json.
 */
export async function opMarketReport(key: string, fixtures: OpFixture[]) {
  const url = `${BASE}/markets?apiKey=${encodeURIComponent(key)}`;
  if (!isCached(url) || !fixtures.length) return;
  const cat = new Map((await cachedJson<OpMarket[]>('OddsPapi', url, { Accept: 'application/json' }, 60 * 24 * 365)).data.filter((m) => m.sportId === 10).map((m) => [m.marketId, m]));
  const rows = new Map<number, { n: number; sample: unknown }>();
  for (const f of fixtures) for (const [id, m] of Object.entries(opMk(f))) {
    const r = rows.get(Number(id));
    if (r) { r.n++; continue; }
    const d = cat.get(Number(id));
    rows.set(Number(id), { n: 1, sample: Object.entries(m.outcomes ?? {}).slice(0, 6).map(([o, v]) => [d?.outcomes.find((x) => x.outcomeId === Number(o))?.outcomeName ?? o, ...Object.entries(v.players ?? {}).slice(0, 3).map(([p, x]) => `${p === '0' ? '' : p + ' '}${(x as { playerName?: string }).playerName ?? ''}@${x.price}`)]) });
  }
  writeJsonFile('winamaxMercados.json', {
    at: new Date().toISOString(), partidos: fixtures.length,
    mercados: [...rows].sort((a, b) => b[1].n - a[1].n).map(([id, r]) => { const d = cat.get(id); return [id, r.n, d?.marketName, d?.marketType, d?.period, d?.handicap, !!d?.playerProp, r.sample]; }),
  });
}

/** Cuotas de Winamax de un grupo de torneos. Con refresh = false solo lee la última descarga guardada. */
export async function opOdds(key: string, group: (typeof OP_GROUPS)[number], refresh: boolean, book: OpBook) {
  const ids = Object.keys(group.tournaments).join(',');
  const url = `${BASE}/odds-by-tournaments?tournamentIds=${ids}&bookmaker=${book}&verbosity=3&apiKey=${encodeURIComponent(key)}`;
  // Sin permiso para descargar: solo la última respuesta guardada (nunca una consulta fuera de presupuesto)
  if (!refresh) return isCached(url) ? cachedJson<OpFixture[]>('OddsPapi', url, { Accept: 'application/json' }, 60 * 24 * 365) : undefined;
  return cachedJson<OpFixture[]>('OddsPapi', url, { Accept: 'application/json' }, 0, true);
}

/** Descarga (si toca y hay presupuesto) y devuelve las cuotas de todos los grupos. */
export async function opFetchAll(key: string, now: Date, info: (m: string) => void): Promise<{ fixtures: OpFixture[]; fetchedAt?: string; markets?: Map<number, OpMarket> }> {
  const s = opState();
  let refresh = false;
  // El contador de la cuenta solo se consulta si puede tocar descargar (más de 2 h desde la última)
  const ageH = s.lastOddsAt ? (now.getTime() - new Date(s.lastOddsAt).getTime()) / 3600e3 : Infinity;
  if (ageH >= 2) {
    try {
      const a = await account(key);
      Object.assign(s, { requestCount: a.count, requestLimit: a.limit, checkedAt: now.toISOString() });
      // Primera vez con la web española: se descarga ya, sin esperar al siguiente turno
      const d = opShouldRefresh(now, s, s.book ? s.lastOddsAt : undefined);
      refresh = d.refresh;
      if (!refresh) info(`Cuotas sin descargar: ${d.why}.`);
    } catch (e) {
      info(`No se pudo leer el contador de la cuenta (${(e as Error).message}): se usan las cuotas guardadas.`);
    }
  }
  let markets: Map<number, OpMarket> | undefined;
  try {
    markets = await opMarkets(key);
  } catch (e) {
    info(`Catálogo de mercados no disponible (${(e as Error).message}): sin él no se traducen las cuotas.`);
    saveState(s);
    return { fixtures: [] };
  }
  const fixtures: OpFixture[] = [];
  let fetchedAt: string | undefined;
  for (const g of OP_GROUPS) {
    try {
      await sleep(600); // la API pide ≥ 0,5 s entre consultas
      // La española primero; si hace menos de 7 días no traía nada de este grupo, directamente la francesa
      const noEs = s.noEs?.[g.name];
      let book: OpBook = !refresh ? s.book?.[g.name] ?? 'winamax.fr' : noEs && now.getTime() - new Date(noEs).getTime() < 7 * 86400e3 ? 'winamax.fr' : 'winamax.es';
      let r = await opOdds(key, g, refresh, book);
      if (!r) continue;
      if (!Array.isArray(r.data)) throw new Error('respuesta inesperada');
      if (refresh && book === 'winamax.es' && !r.data.some((f) => opBook(f) === 'winamax.es')) {
        s.requestCount = (s.requestCount ?? 0) + 1;
        (s.noEs ??= {})[g.name] = now.toISOString();
        info(`${g.name}: la web española de Winamax no trae cuotas; se usa la francesa.`);
        book = 'winamax.fr';
        await sleep(600);
        r = await opOdds(key, g, true, book);
        if (!r || !Array.isArray(r.data)) throw new Error('respuesta inesperada');
      }
      if (refresh) (s.book ??= {})[g.name] = book;
      fixtures.push(...r.data);
      fetchedAt = !fetchedAt || r.fetchedAt < fetchedAt ? r.fetchedAt : fetchedAt;
      if (!r.cached) { s.lastOddsAt = r.fetchedAt; s.requestCount = (s.requestCount ?? 0) + 1; delete s.lastError; }
    } catch (e) {
      s.lastError = `${g.name}: ${(e as Error).message}`;
      info(`${g.name}: ${(e as Error).message}`);
    }
  }
  saveState(s);
  return { fixtures, fetchedAt, markets };
}

/**
 * Traduce las cuotas de Winamax de un partido a nuestros identificadores de selección. Solo partido completo (90 min),
 * mercados activos y opciones con nombre conocido, más goles y resultado de la 1.ª parte. Hándicap solo con líneas de medio
 * gol: la línea es la del local (comprobado el 12/12/2026: «1» con −2,5 pagaba 11 y con +2,5, 1,01).
 */
export function opToSelections(fx: OpFixture, markets: Map<number, OpMarket>): { selectionId: string; price: number; at?: string }[] {
  const out: { selectionId: string; price: number; at?: string }[] = [];
  const bm = opMk(fx);
  const half = (h: number) => Math.abs(h % 1) === 0.5;
  for (const [mid, m] of Object.entries(bm)) {
    const def = markets.get(Number(mid));
    if (!def || def.playerProp || !['fulltime', 'p1'].includes(def.period) || m.marketActive === false) continue;
    const t = def.marketType, L = def.handicap, p1 = def.period === 'p1';
    for (const [oid, o] of Object.entries(m.outcomes ?? {})) {
      const p = o.players?.['0'];
      if (!p?.price || p.price <= 1 || p.active === false) continue;
      const name = def.outcomes.find((x) => x.outcomeId === Number(oid))?.outcomeName?.trim();
      if (!name) continue;
      const ou = name === 'Over' ? 'O' : name === 'Under' ? 'U' : undefined;
      let id: string | undefined;
      if (p1) {
        if (t === '1x2') id = { '1': 'H1:H', X: 'H1:D', '2': 'H1:A' }[name];
        else if (t === 'doublechance') id = { '1X': 'H1DC:1X', '12': 'H1DC:12', '2X': 'H1DC:X2', X2: 'H1DC:X2' }[name];
        else if (t === 'totals' && ou && half(L)) id = `1H:${L}:${ou}`;
        else if ((t === 'teamtotals-team1' || t === 'teamtotals-team2') && ou && L === 0.5) id = `T1H:${t.endsWith('1') ? 'H' : 'A'}:0.5:${ou}`;
      } else if (t === 'spreads' && half(L)) id = name === '1' ? `AH:${L}:H` : name === '2' ? `AH:${L}:A` : undefined;
      else if (t === 'wineitherh-team1' || t === 'wineitherh-team2') id = name === 'Yes' || name === 'No' ? `WEH:${t.endsWith('1') ? 'H' : 'A'}:${name[0]}` : undefined;
      else if (t === 'totals-shots' && ou && half(L)) id = `SHT:${L}:${ou}`;
      else if (t === '1x2') id = { '1': '1X2:H', X: '1X2:D', '2': '1X2:A' }[name];
      else if (t === 'bothteamsscore' || /both teams to score/i.test(def.marketName)) id = name === 'Yes' ? 'BTTS:Y' : name === 'No' ? 'BTTS:N' : undefined;
      else if (t === 'doublechance') id = { '1X': 'DC:1X', '12': 'DC:12', '2X': 'DC:X2', X2: 'DC:X2' }[name];
      else if (t === 'drawnobet') id = name === '1' ? 'DNB:H' : name === '2' ? 'DNB:A' : undefined;
      else if (t === 'totals' && ou && half(L)) id = `OU:${L}:${ou}`;
      else if ((t === 'teamtotals-team1' || t === 'teamtotals-team2') && ou && half(L)) id = `TT:${t.endsWith('1') ? 'H' : 'A'}:${L}:${ou}`;
      else if (t === 'totals-corners' && ou && half(L)) id = `CRN:${L}:${ou}`;
      else if ((t === 'teamtotals-corners-team1' || t === 'teamtotals-corners-team2') && ou && half(L)) id = `CRT:${t.endsWith('1') ? 'H' : 'A'}:${L}:${ou}`;
      if (id) out.push({ selectionId: id, price: p.price, at: p.changedAt });
    }
  }
  // Una cuota por selección (si el catálogo repitiera un mercado, gana la primera)
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(x.selectionId) ? false : (seen.add(x.selectionId), true)));
}

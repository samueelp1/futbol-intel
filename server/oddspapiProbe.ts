// Prueba ÚNICA de OddsPapi (plan gratuito: 250 consultas/mes). Comprueba si la clave da acceso a Winamax y qué
// mercados trae, y deja un resumen en server/data/oddspapiProbe.json (sin la clave). Si ese archivo ya existe, no
// hace nada. Gasta como mucho 4 consultas: la de la cuenta no cuenta; 2 de cuotas (Winamax Francia) y, solo si
// Winamax Francia no está en el plan, 1-2 más probando Winamax España / Alemania.
import { readJsonFile, writeJsonFile } from './util';

const BASE = 'https://api.oddspapi.io/v4';
/** Identificadores de torneo (los de Sportradar que usa OddsPapi): 5 grandes ligas, y Champions + Europa League. */
const GROUPS = [
  { name: 'Premier, LaLiga, Serie A, Bundesliga, Ligue 1', ids: '17,8,23,35,34' },
  { name: 'Champions y Europa League', ids: '7,679' },
];
const BOOKS = ['winamax.fr', 'winamax.es', 'winamax.de'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Quita cualquier rastro de la clave y campos personales de una respuesta antes de guardarla. */
function clean(v: unknown, key: string): unknown {
  if (typeof v === 'string') return v.includes(key) ? 'REDACTED' : v;
  if (Array.isArray(v)) return v.map((x) => clean(x, key));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!/key|token|mail|password|secret|phone|user/i.test(k)) o[k] = clean(x, key);
    return o;
  }
  return v;
}

async function get(path: string, params: Record<string, string>, key: string) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('apiKey', key);
  const r = await fetch(u, { headers: { Accept: 'application/json' } });
  const text = await r.text();
  let body: unknown = text.slice(0, 600);
  try { body = JSON.parse(text); } catch { /* texto */ }
  return { status: r.status, body: clean(body, key) };
}

type Fx = Record<string, unknown> & { bookmakerOdds?: Record<string, { markets?: Record<string, { outcomes?: Record<string, unknown> }> }> };

/** Resumen de una respuesta de cuotas: partidos, partidos con la casa y qué mercados trae. */
function summarize(body: unknown, book: string) {
  if (!Array.isArray(body)) return { error: body };
  const fx = body as Fx[];
  const withBook = fx.filter((f) => f.bookmakerOdds?.[book]?.markets && Object.keys(f.bookmakerOdds[book].markets!).length);
  const freq: Record<string, number> = {};
  for (const f of withBook) for (const m of Object.keys(f.bookmakerOdds![book].markets!)) freq[m] = (freq[m] ?? 0) + 1;
  const first = withBook[0];
  return {
    fixtures: fx.length, fixturesWithBook: withBook.length,
    fixtureFields: fx[0] ? Object.keys(fx[0]) : [],
    sampleFixture: first ? Object.fromEntries(Object.entries(first).filter(([k]) => k !== 'bookmakerOdds')) : undefined,
    markets: Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 80),
    sampleMarkets: first ? first.bookmakerOdds![book].markets : undefined,
  };
}

export async function oddsPapiProbe(key: string): Promise<string | undefined> {
  if (readJsonFile<unknown>('oddspapiProbe.json', null)) return undefined;
  const out: Record<string, unknown> = { at: new Date().toISOString() };
  try {
    out.account = await get('/account', {}, key);
    await sleep(1200);
    let book = BOOKS[0];
    const results: Record<string, unknown> = {};
    for (const g of GROUPS) {
      let r = await get('/odds-by-tournaments', { tournamentIds: g.ids, bookmaker: book, verbosity: '3' }, key);
      // Winamax Francia fuera del plan: se prueba la siguiente web de Winamax (una vez)
      while (r.status === 403 && BOOKS.indexOf(book) < BOOKS.length - 1) {
        await sleep(1200);
        book = BOOKS[BOOKS.indexOf(book) + 1];
        r = await get('/odds-by-tournaments', { tournamentIds: g.ids, bookmaker: book, verbosity: '3' }, key);
      }
      results[g.name] = { status: r.status, bookmaker: book, ...(r.status === 200 ? summarize(r.body, book) : { error: r.body }) };
      await sleep(1200);
      if (r.status === 403 || r.status === 401) break;
    }
    out.odds = results;
  } catch (e) {
    out.error = String((e as Error).message).replaceAll(key, 'REDACTED');
  }
  writeJsonFile('oddspapiProbe.json', out);
  return 'prueba de OddsPapi hecha';
}

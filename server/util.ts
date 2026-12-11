// Utilidades del servidor: caché en disco con TTL, fetch con registro de fuente y normalización de nombres.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// FBI_STORE_DIR permite aislar caché y datos (p. ej. en pruebas) sin tocar los reales
const store = process.env.FBI_STORE_DIR ?? here;
export const CACHE_DIR = path.join(store, '.cache');
export const DATA_DIR = path.join(store, 'data');
for (const d of [CACHE_DIR, DATA_DIR]) fs.mkdirSync(d, { recursive: true });

export interface FetchLog {
  source: string;
  url: string;
  at: string;
  ok: boolean;
  status?: number;
  cached: boolean;
  error?: string;
}

export const fetchLog: FetchLog[] = [];

/** Elimina claves de la URL antes de registrarla */
const redact = (u: string) => u.replace(/(apiKey|api_key|key)=[^&]+/gi, '$1=REDACTED');

/** Nombre del fichero de caché: inicio de la URL en base64. `suffix` distingue URLs largas que solo difieren al final
 *  (sin sufijo el nombre no cambia, así las cachés existentes siguen valiendo). */
const cacheName = (url: string, suffix: string) => path.join(CACHE_DIR, `${Buffer.from(url).toString('base64url').slice(0, 180)}${suffix ? `-${suffix}` : ''}.json`);
/** El nombre se calcula con la URL SIN claves (la caché puede guardarse fuera del ordenador, p. ej. en GitHub).
 *  Si existe un fichero antiguo nombrado con la clave dentro, se renombra al vuelo para no perder la caché. */
const cacheFile = (url: string, suffix = '') => {
  const f = cacheName(redact(url), suffix);
  if (!fs.existsSync(f)) {
    const old = cacheName(url, suffix);
    if (old !== f && fs.existsSync(old)) try { fs.renameSync(old, f); } catch { /* se descargará de nuevo */ }
  }
  return f;
};

export function cacheFresh(url: string, ttlMin: number): boolean {
  const f = cacheFile(url);
  if (!fs.existsSync(f)) return false;
  try {
    const c = JSON.parse(fs.readFileSync(f, 'utf8')) as { fetchedAt: string };
    return Date.now() - new Date(c.fetchedAt).getTime() < ttlMin * 60e3;
  } catch {
    return false;
  }
}

/** Segundos a esperar tras un 429: cabecera Retry-After / X-RequestCounter-Reset o el texto "Wait N seconds". */
function waitSeconds429(res: Response, body: string): number {
  const h = Number(res.headers.get('retry-after') ?? res.headers.get('x-requestcounter-reset'));
  if (h > 0) return h;
  const m = /wait (\d+) seconds?/i.exec(body);
  return m ? Number(m[1]) : 10;
}

/** Fecha de la última descarga guardada en caché para una URL (sin importar su antigüedad). */
export function cacheFetchedAt(url: string): string | undefined {
  const f = cacheFile(url);
  if (!fs.existsSync(f)) return undefined;
  try {
    return (JSON.parse(fs.readFileSync(f, 'utf8')) as { fetchedAt: string }).fetchedAt;
  } catch {
    return undefined;
  }
}

/** ¿Hay una respuesta guardada de esta URL (sin descargar nada)? */
export const isCached = (url: string, suffix = '') => fs.existsSync(cacheFile(url, suffix));

export async function cachedJson<T>(
  source: string, url: string, headers: Record<string, string>, ttlMin: number, force = false,
  onHeaders?: (h: Headers) => void,
  /** true: la respuesta es texto (CSV), no JSON */
  asText = false,
  /** Sufijo para el nombre del fichero de caché (URLs largas que solo difieren al final) */
  cacheSuffix = '',
): Promise<{ data: T; fetchedAt: string; cached: boolean }> {
  const file = cacheFile(url, cacheSuffix);
  if (!force && fs.existsSync(file)) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8')) as { fetchedAt: string; data: T };
    if (Date.now() - new Date(c.fetchedAt).getTime() < ttlMin * 60e3) {
      fetchLog.push({ source, url: redact(url), at: new Date().toISOString(), ok: true, cached: true });
      return { data: c.data, fetchedAt: c.fetchedAt, cached: true };
    }
  }
  try {
    let res = await fetch(url, { headers });
    onHeaders?.(res.headers);
    // Límite de peticiones: se espera lo que indique la API y se reintenta (máx. 2 veces, esperas ≤ 65 s)
    for (let attempt = 0; res.status === 429 && attempt < 2; attempt++) {
      const wait = waitSeconds429(res, await res.text());
      if (wait > 65) break;
      fetchLog.push({ source, url: redact(url), at: new Date().toISOString(), ok: false, status: 429, cached: false, error: `Límite alcanzado: reintento en ${wait} s` });
      await sleep((wait + 1) * 1000);
      res = await fetch(url, { headers });
      onHeaders?.(res.headers);
    }
    if (!res.ok) {
      const body = await res.text();
      throw Object.assign(new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`), { status: res.status });
    }
    const data = (asText ? await res.text() : await res.json()) as T;
    const fetchedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify({ fetchedAt, data }));
    fetchLog.push({ source, url: redact(url), at: fetchedAt, ok: true, status: res.status, cached: false });
    return { data, fetchedAt, cached: false };
  } catch (e) {
    const err = e as Error & { status?: number };
    fetchLog.push({ source, url: redact(url), at: new Date().toISOString(), ok: false, status: err.status, cached: false, error: err.message });
    throw err;
  } finally {
    if (fetchLog.length > 300) fetchLog.splice(0, fetchLog.length - 300);
  }
}

export function readJsonFile<T>(name: string, fallback: T): T {
  const f = path.join(DATA_DIR, name);
  if (!fs.existsSync(f)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonFile(name: string, data: unknown) {
  const f = path.join(DATA_DIR, name);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, f);
}

// ---------- Cruce de nombres de equipos entre proveedores ----------
// Cada proveedor escribe los nombres a su manera ("Real Sociedad de Fútbol" / "Real Sociedad", "Man Utd" /
// "Manchester United FC"). Un cruce erróneo es muy grave (cuotas o bajas asignadas al equipo equivocado),
// así que se exige coincidencia en las palabras DISTINTIVAS y la asignación es uno a uno.

/** Alias habituales → forma canónica (se aplican sobre el nombre ya normalizado). */
const ALIASES: [RegExp, string][] = [
  [/\bman utd\b|\bman united\b/g, 'manchester united'], [/\bman city\b/g, 'manchester city'], [/\butd\b/g, 'united'],
  [/\bspurs\b/g, 'tottenham'], [/\bwolves\b/g, 'wolverhampton wanderers'], [/\bnottm\b|\bnott m\b/g, 'nottingham'],
  [/\bpsg\b|\bparis sg\b/g, 'paris saint germain'], [/\bst\b/g, 'saint'], [/\binternazionale\b/g, 'inter'], [/\bmilano\b/g, 'milan'],
  [/\bmunich\b/g, 'munchen'], [/\bcologne\b|\bkoeln\b/g, 'koln'], [/\bgladbach\b/g, 'monchengladbach'], [/\bathletic bilbao\b/g, 'athletic'],
  // Nombres abreviados de football-data.co.uk
  [/\bespanol\b/g, 'espanyol'], [/\bath madrid\b/g, 'atletico madrid'], [/\bath bilbao\b/g, 'athletic'], [/\bhamburger\b/g, 'hamburg'], [/^milan$/g, 'ac milan'],
  [/\bsporting cp\b|\bsporting portugal\b/g, 'sporting lisbon'], [/\blyonnais\b/g, 'lyon'], [/\brennais\b/g, 'rennes'], [/\bbrestois\b/g, 'brest'],
  [/\bstephanois\b/g, 'saint etienne'], [/\bespanyol barcelona\b/g, 'espanyol'], [/\bvallecano madrid\b/g, 'vallecano'], [/\bmonchengladbach\b/g, 'monchengladbach'], [/\bqpr\b/g, 'queens park rangers'], [/\bbrighton and hove albion\b|\bbrighton hove albion\b/g, 'brighton'],
];
/** Palabras sin valor para distinguir que se eliminan. */
const NOISE = /\b(fc|cf|afc|sc|ssc|ss|sv|vfb|vfl|tsg|fsv|rc|rcd|cd|ud|sd|ca|bc|club|clube|de|del|la|le|el|der|di|calcio|hotspur|futbol|football|balompie|sad|1|04|05|1846|1899|1900|1901|1904|1907|1909|1910|1913)\b/g;
/** Palabras comunes a muchos clubes: no distinguen por sí solas (Real Madrid ≠ Real Sociedad). */
// «ac»/«as» se conservan como genéricos: separan AC Milan de Inter (ambos «Milan»)
const PREFIX = new Set(['ac', 'as', 'real','atletico', 'athletic', 'sporting', 'deportivo', 'racing', 'olympique', 'borussia', 'bayer', 'union', 'inter', 'stade', 'dynamo', 'dinamo', 'lokomotiv', 'fk', 'sk', 'nk', 'bk', 'if', 'ik', 'cp']);
const SUFFIX = new Set(['united', 'city', 'town', 'rovers', 'wanderers', 'albion', 'county']);
const isGeneric = (t: string) => PREFIX.has(t) || SUFFIX.has(t);
/** Ciudades con varios clubes: compartir solo la ciudad no basta. */
const CITY = new Set(['madrid', 'barcelona', 'milan', 'manchester', 'london', 'lisbon', 'glasgow', 'munchen', 'sevilla', 'roma', 'genova', 'torino', 'berlin', 'paris', 'liverpool', 'bristol', 'sheffield', 'nottingham', 'birmingham']);

/** Normaliza nombres (acentos, sufijos FC/CF/AFC..., alias). */
export function normName(s: string): string {
  let x = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of ALIASES) x = x.replace(re, rep);
  return x.replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
}

const tokens = (s: string) => s.split(' ').filter((t) => t.length > 1);

/** Similitud 0-1 entre dos nombres de equipo. */
export function teamSimilarity(a: string, b: string): number {
  const x = normName(a), y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tx = tokens(x), ty = tokens(y);
  // Conflicto de genéricos: ambos los tienen y no comparten ninguno (Manchester City/United, Real/Atlético Madrid)
  for (const G of [PREFIX, SUFFIX]) {
    const gx = tx.filter((t) => G.has(t)), gy = ty.filter((t) => G.has(t));
    if (gx.length && gy.length && !gx.some((t) => gy.includes(t))) return 0;
  }
  const dx = tx.filter((t) => !isGeneric(t)), dy = ty.filter((t) => !isGeneric(t));
  if (!dx.length || !dy.length) {
    // Un nombre solo tiene genéricos ("Inter"): vale si todas sus palabras están en el otro
    const [short, long] = tx.length <= ty.length ? [tx, ty] : [ty, tx];
    return short.every((t) => long.includes(t)) ? 0.75 : 0;
  }
  const commonT = dx.filter((t) => dy.includes(t));
  const common = commonT.length;
  if (!common) return 0;
  // Si solo comparten la ciudad y alguno tiene otras palabras propias, son clubes distintos (Rayo/Real Madrid)
  if (commonT.every((t) => CITY.has(t)) && (dx.some((t) => !dy.includes(t) && !CITY.has(t)) || dy.some((t) => !dx.includes(t) && !CITY.has(t)))) return 0;
  const cover = common / Math.min(dx.length, dy.length); // palabras distintivas del nombre corto presentes en el largo
  const extra = Math.abs(dx.length - dy.length) + Math.abs(tx.length - dx.length - (ty.length - dy.length)); // palabras sobrantes
  return Math.max(0, Math.min(0.97, 0.55 + 0.42 * cover - 0.03 * extra));
}

/** Coinciden si la similitud es alta (≥ 0.7). */
export const sameTeam = (a: string, b: string) => teamSimilarity(a, b) >= 0.7;

/** Mejor equipo para un nombre entre candidatos (o undefined si ninguno es suficientemente parecido o hay empate). */
export function bestTeam<T>(name: string, candidates: T[], nameOf: (t: T) => string, min = 0.7): T | undefined {
  let best: T | undefined, bestS = 0, second = 0;
  for (const c of candidates) {
    const s = teamSimilarity(name, nameOf(c));
    if (s > bestS) { second = bestS; bestS = s; best = c; } else if (s > second) second = s;
  }
  // Ambigüedad: dos candidatos igual de parecidos → no se asigna
  return bestS >= min && bestS - second > 0.05 ? best : undefined;
}

/**
 * Empareja eventos de otro proveedor con nuestros partidos, uno a uno, exigiendo que local y visitante coincidan
 * y que la fecha esté a menos de 36 h. Devuelve un mapa evento → partido.
 */
export function matchFixtures<E, F>(events: E[], fixtures: F[], ev: (e: E) => { home: string; away: string; at: string }, fx: (f: F) => { home: string; away: string; at: string }, min = 0.7): Map<E, F> {
  const pairs: { e: E; f: F; s: number }[] = [];
  for (const e of events) {
    const a = ev(e);
    for (const f of fixtures) {
      const b = fx(f);
      if (Math.abs(new Date(a.at).getTime() - new Date(b.at).getTime()) > 36 * 3600e3) continue;
      const s = Math.min(teamSimilarity(a.home, b.home), teamSimilarity(a.away, b.away));
      if (s >= min) pairs.push({ e, f, s });
    }
  }
  pairs.sort((p, q) => q.s - p.s);
  const out = new Map<E, F>();
  const usedF = new Set<F>();
  for (const p of pairs) {
    if (out.has(p.e) || usedF.has(p.f)) continue;
    out.set(p.e, p.f);
    usedF.add(p.f);
  }
  return out;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

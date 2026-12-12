// Prueba ÚNICA de BSD, 2.ª parte: forma de las plantillas, de las estadísticas de temporada por jugador y de los
// árbitros (para Bundesliga y Ligue 1). Deja un resumen pequeño, sin la clave, en server/data/bsdProbe.json.
import { readJsonFile, sleep, writeJsonFile } from './util';

const BASE = 'https://sports.bzzoiro.com/api/v2';
function trim(v: unknown, n: number, depth = 0): unknown {
  if (typeof v === 'string') return v.slice(0, 120);
  if (Array.isArray(v)) return [...v.slice(0, n).map((x) => trim(x, n, depth + 1)), ...(v.length > n ? [`(+${v.length - n})`] : [])];
  if (v && typeof v === 'object') return depth > 6 ? '…' : Object.fromEntries(Object.entries(v).slice(0, 80).map(([k, x]) => [k, trim(x, n, depth + 1)]));
  return v;
}

export async function bsdProbe(key: string): Promise<string | undefined> {
  if (readJsonFile<{ v?: number }>('bsdProbe.json', {}).v === 3) return undefined;
  const get = async (path: string) => {
    await sleep(150);
    const r = await fetch(BASE + path, { headers: { Authorization: `Token ${key}`, Accept: 'application/json' } });
    const t = (await r.text()).replaceAll(key, 'REDACTED');
    try { return { s: r.status, b: JSON.parse(t) as Record<string, unknown> }; } catch { return { s: r.status, b: { texto: t.slice(0, 200) } as Record<string, unknown> }; }
  };
  const out: Record<string, unknown> = { v: 3, at: new Date().toISOString() };
  try {
    for (const [lg, team] of [[5, 79], [6, 114]]) {
      const season = await get(`/leagues/${lg}/season/`);
      const sid = (season.b.season as { id?: number } | undefined)?.id;
      out[`liga${lg}`] = { sid, squad: trim(await get(`/teams/${team}/squad/`), 4), stats: trim(await get(`/teams/${team}/player-stats/?season_id=${sid}&league_id=${lg}`), 5) };
    }
    const ref = ((await get('/referees/?league_id=5&limit=3')).b.results ?? []) as { id: number }[];
    if (ref[0]) out.referee = trim(await get(`/referees/${ref[0].id}/`), 2);
  } catch (e) {
    out.error = String((e as Error).message).replaceAll(key, 'REDACTED');
  }
  writeJsonFile('bsdProbe.json', out);
  return 'prueba de BSD (plantillas) hecha';
}

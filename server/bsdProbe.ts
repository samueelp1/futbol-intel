// Prueba ÚNICA de BSD (sports.bzzoiro.com, plan gratuito: 7.500 consultas/día). Comprueba qué da la clave para nuestras
// ligas y deja un resumen pequeño en server/data/bsdProbe.json (sin la clave). Si ese archivo ya existe, no hace nada.
import { readJsonFile, writeJsonFile } from './util';

const BASE = 'https://sports.bzzoiro.com/api/v2';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WANT = /premier league|la ?liga|serie a|bundesliga|ligue 1|champions league|europa league|conference league|eredivisie|primeira|liga portugal|s[uü]per lig|eliteserien|hnl|nb i|chance|fortuna/i;

/** Recorta una respuesta: listas a `n` elementos y textos largos, para guardar solo la forma y una muestra. */
function trim(v: unknown, n: number, depth = 0): unknown {
  if (typeof v === 'string') return v.slice(0, 160);
  if (Array.isArray(v)) return [...v.slice(0, n).map((x) => trim(x, n, depth + 1)), ...(v.length > n ? [`(+${v.length - n})`] : [])];
  if (v && typeof v === 'object') return depth > 7 ? '…' : Object.fromEntries(Object.entries(v).slice(0, 70).map(([k, x]) => [k, trim(x, n, depth + 1)]));
  return v;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function bsdProbe(key: string): Promise<string | undefined> {
  if (readJsonFile<unknown>('bsdProbe.json', null)) return undefined;
  let calls = 0;
  const get = async (path: string): Promise<{ s: number; b: any }> => {
    calls++;
    await sleep(120);
    const r = await fetch(BASE + path, { headers: { Authorization: `Token ${key}`, Accept: 'application/json' } });
    const t = (await r.text()).replaceAll(key, 'REDACTED');
    try { return { s: r.status, b: JSON.parse(t) }; } catch { return { s: r.status, b: t.slice(0, 300) }; }
  };
  const list = (b: any): any[] => (Array.isArray(b) ? b : b?.results ?? b?.events ?? b?.leagues ?? []);
  const out: Record<string, unknown> = { at: new Date().toISOString() };
  try {
    const lg = await get('/leagues/?limit=200');
    const all = list(lg.b);
    out.leaguesStatus = lg.s;
    if (lg.s !== 200) out.error = lg.b;
    out.leagueSample = trim(all[0], 2);
    const ls = all.filter((l) => WANT.test(String(l.name)) && !l.is_women);
    out.leagues = ls.map((l) => [l.id, l.name, l.country?.name ?? l.country]);
    const d = (o: number) => new Date(Date.now() + o * 86400e3).toISOString().slice(0, 10);
    const per: Record<string, unknown> = {};
    const main = ls.filter((l) => /^(premier league|la ?liga|serie a|bundesliga|ligue 1|uefa champions league|champions league|uefa europa league|europa league)$/i.test(String(l.name).trim())
      && /england|spain|italy|germany|france|europe|world|international|^$/i.test(String(l.country?.name ?? l.country ?? '')));
    for (const l of main) {
      const ev = await get(`/events/?league_id=${l.id}&date_from=${d(-9)}&date_to=${d(4)}&limit=200`);
      const evs = list(ev.b);
      const o: any = { name: l.name, country: l.country?.name ?? l.country, status: ev.s, events: evs.length, sample: trim(evs[0], 2), list: evs.map((e) => [e.id, e.event_date, e.home_team?.name ?? e.home_team, e.away_team?.name ?? e.away_team, e.status, e.home_score, e.away_score]) };
      const up = evs.filter((e) => new Date(e.event_date).getTime() > Date.now()).sort((a, b) => String(a.event_date).localeCompare(String(b.event_date))).slice(0, 3);
      const done = evs.filter((e) => e.status === 'finished').slice(-6);
      o.upcoming = [];
      for (const e of up) { const x = await get(`/events/${e.id}/lineups/`); o.upcoming.push({ id: e.id, s: x.s, lineup: trim(x.b, 14) }); }
      if (up[0]) o.detail = trim((await get(`/events/${up[0].id}/`)).b, 2);
      o.stats = [];
      for (const e of done) { const x = await get(`/events/${e.id}/stats/`); o.stats.push({ id: e.id, s: x.s, est: x.b?.xg_estimated, home: trim(x.b?.stats?.home, 2), away: trim(x.b?.stats?.away, 2), shots: x.b?.shotmap?.length }); }
      if (done[0]) { const x = await get(`/events/${done[0].id}/player-stats/`); o.playerStats = trim(x.b, 2); }
      per[l.id] = o;
    }
    out.per = per;
  } catch (e) {
    out.error = String((e as Error).message).replaceAll(key, 'REDACTED');
  }
  out.calls = calls;
  writeJsonFile('bsdProbe.json', out);
  return `prueba de BSD hecha (${calls} consultas)`;
}

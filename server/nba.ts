// NBA: partidos de la temporada (balldontlie, guardados y ampliados de forma incremental), estadísticas de jugadores
// partido a partido (nba.com) y cuotas de referencia (The Odds API: ganador, hándicap, total y, bajo demanda, jugadores). Nunca inventa datos: lo que falta queda en `warnings`.
import { samePlayerName } from '../src/lib/names';
import type { NbaDataset, NbaGame, NbaPlayer, NbaTeam, OddsQuote, SourceRef } from '../src/types';
import { bdlGames, bdlTeams, nbaSeason, type BdlGame } from './providers/balldontlie';
import { nbaPlayerLogs } from './providers/nbaStats';
import { NBA_PROP_MARKETS, oaEventProps, oaEvents, oaOdds, oddsCacheAgeMin, oddsCostPerComp, oddsQuota, type OaEvent, type OaEventOdds } from './providers/oddsApi';
import { normName, readJsonFile, writeJsonFile } from './util';

/** Cuotas de jugadores guardadas por partido (respuesta original de The Odds API). */
type PropsStore = Record<string, { fetchedAt: string; eventId: string; data: OaEventOdds }>;
const PROP_STAT: Record<string, string> = { player_points: 'PTS', player_rebounds: 'REB', player_assists: 'AST', player_threes: 'FG3' };
const propCost = (regions: string) => NBA_PROP_MARKETS.length * regions.split(',').length;
const pname = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((t) => t && !['jr', 'sr', 'ii', 'iii', 'iv'].includes(t)).join(' ');

/** Busca al jugador por nombre entre los de los dos equipos del partido (único o nada). */
function findPlayer(name: string, cands: NbaPlayer[]): NbaPlayer | undefined {
  const n = pname(name);
  const exact = cands.filter((p) => pname(p.name) === n);
  if (exact.length === 1) return exact[0];
  const loose = cands.filter((p) => samePlayerName(pname(p.name), n));
  return loose.length === 1 ? loose[0] : undefined;
}

/** Cuotas de jugador: para cada jugador, estadística y línea, la casa de menor margen con «más» y «menos». */
function propQuotes(ev: OaEventOdds, gameId: string, fetchedAt: string, cands: NbaPlayer[]): { quotes: OddsQuote[]; unmatched: Set<string> } {
  const fams = new Map<string, { book: string; o?: number; u?: number }[]>();
  const unmatched = new Set<string>();
  for (const b of ev.bookmakers) for (const m of b.markets) {
    const stat = PROP_STAT[m.key];
    if (!stat) continue;
    const per = new Map<string, { o?: number; u?: number }>();
    for (const o of m.outcomes) {
      if (!o.description || o.point === undefined || o.point % 1 === 0) continue; // solo líneas .5 (sin empate)
      const p = findPlayer(o.description, cands);
      if (!p) { unmatched.add(o.description); continue; }
      const k = `${stat}:${o.point}:${p.id}`;
      const x = per.get(k) ?? {};
      if (o.name === 'Over') x.o = o.price; else if (o.name === 'Under') x.u = o.price;
      per.set(k, x);
    }
    for (const [k, x] of per) if (x.o && x.u) fams.set(k, [...(fams.get(k) ?? []), { book: b.title, ...x }]);
  }
  const quotes: OddsQuote[] = [];
  for (const [k, offers] of fams) {
    const best = offers.sort((a, b) => 1 / a.o! + 1 / a.u! - (1 / b.o! + 1 / b.u!))[0];
    const [stat, line, pid] = k.split(':');
    quotes.push({ fixtureId: gameId, selectionId: `P:${stat}:${line}:O:${pid}`, price: best.o!, bookmaker: best.book, fetchedAt, verification: 'verificado', reference: true });
    quotes.push({ fixtureId: gameId, selectionId: `P:${stat}:${line}:U:${pid}`, price: best.u!, bookmaker: best.book, fetchedAt, verification: 'verificado', reference: true });
  }
  return { quotes, unmatched };
}

export interface NbaKeys { bdl?: string; odds?: string; oddsRegions: string }

let latest: NbaDataset | null = readJsonFile<NbaDataset | null>('nba_snapshot.json', null);
let running: Promise<NbaDataset> | null = null;
export const getNba = () => latest;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const nick = (name: string) => normName(name).split(' ').pop() ?? ''; // Lakers, Clippers, 76ers… únicos en la liga

function toGame(g: BdlGame): NbaGame {
  const state = (g.status_state ?? '').toLowerCase();
  const final = state === 'final' || /final/i.test(g.status);
  const live = state === 'in' || (!final && g.home_team_score + g.visitor_team_score > 0);
  return {
    id: `NBA-${g.id}`, date: g.date, datetime: g.datetime ?? `${g.date}T23:30:00Z`, postseason: g.postseason,
    status: final ? 'finalizado' : live ? 'en_juego' : 'programado',
    homeId: String(g.home_team.id), awayId: String(g.visitor_team.id),
    homeScore: final || live ? g.home_team_score : undefined, awayScore: final || live ? g.visitor_team_score : undefined,
  };
}

/** Cuotas de referencia: para cada mercado, la casa con menor margen que lo ofrece completo. */
function nbaQuotes(ev: OaEvent, gameId: string, fetchedAt: string): OddsQuote[] {
  const fams = new Map<string, { book: string; sel: { id: string; price: number }[] }[]>();
  for (const b of ev.bookmakers) for (const m of b.markets) {
    const groups = new Map<string, { id: string; price: number }[]>();
    for (const o of m.outcomes) {
      const isHome = o.name === ev.home_team;
      let fam: string | undefined, id: string | undefined;
      if (m.key === 'h2h') { fam = 'ML'; id = `ML:${isHome ? 'H' : 'A'}`; }
      else if (m.key === 'spreads' && o.point !== undefined) { const hl = isHome ? o.point : -o.point; fam = `SPR:${hl}`; id = `SPR:${hl}:${isHome ? 'H' : 'A'}`; }
      else if (m.key === 'totals' && o.point !== undefined) { fam = `TOT:${o.point}`; id = `TOT:${o.point}:${o.name === 'Over' ? 'O' : 'U'}`; }
      if (fam && id) groups.set(fam, [...(groups.get(fam) ?? []), { id, price: o.price }]);
    }
    for (const [fam, sel] of groups) if (sel.length === 2) fams.set(fam, [...(fams.get(fam) ?? []), { book: b.title, sel }]);
  }
  const out: OddsQuote[] = [];
  for (const offers of fams.values()) {
    const best = offers.sort((a, b) => a.sel.reduce((s, x) => s + 1 / x.price, 0) - b.sel.reduce((s, x) => s + 1 / x.price, 0))[0];
    for (const s of best.sel) out.push({ fixtureId: gameId, selectionId: s.id, price: s.price, bookmaker: best.book, fetchedAt, verification: 'verificado', reference: true });
  }
  return out;
}

export async function refreshNba(keys: NbaKeys, opts: { force: boolean; odds: 'refresh' | 'cache' }): Promise<NbaDataset> {
  while (running) await running.catch(() => undefined);
  running = build(keys, opts);
  try { return (latest = await running); } finally { running = null; }
}

async function build(keys: NbaKeys, opts: { force: boolean; odds: 'refresh' | 'cache' }): Promise<NbaDataset> {
  if (!keys.bdl) throw new Error('Falta BALLDONTLIE_KEY en .env');
  const now = new Date();
  const season = nbaSeason(now);
  const sources: SourceRef[] = [];
  const warnings: NbaDataset['warnings'] = [];
  // Equipos actuales (ids 1-30; el resto son franquicias históricas)
  const t = await bdlTeams(keys.bdl);
  const teams: Record<string, NbaTeam> = {};
  for (const x of t.data.data.filter((x) => x.id <= 30)) teams[String(x.id)] = { id: String(x.id), name: x.full_name, city: x.city, abbr: x.abbreviation, conference: x.conference, division: x.division };
  // Partidos: se guardan en disco y en cada actualización solo se piden los de los últimos días y la semana próxima
  const store = readJsonFile<{ season: number; games: Record<string, NbaGame> }>('nba_games.json', { season, games: {} });
  if (store.season !== season) { store.season = season; store.games = {}; }
  const finals = Object.values(store.games).filter((g) => g.status === 'finalizado').map((g) => g.date).sort();
  const from = finals.length ? ymd(new Date(new Date(finals[finals.length - 1]).getTime() - 2 * 86400e3)) : `${season}-10-01`;
  const to = ymd(new Date(now.getTime() + 7 * 86400e3));
  const r = await bdlGames(keys.bdl, season, from, to, opts.force);
  for (const g of r.games) if (g.home_team.id <= 30 && g.visitor_team.id <= 30 && !g.postponed) store.games[`NBA-${g.id}`] = toGame(g);
  writeJsonFile('nba_games.json', store);
  const games = Object.values(store.games).sort((a, b) => a.datetime.localeCompare(b.datetime));
  sources.push({ name: `balldontlie — ${games.filter((g) => g.status === 'finalizado').length} partidos jugados de la temporada ${season}/${String(season + 1).slice(2)}`, url: 'https://www.balldontlie.io', fetchedAt: r.fetchedAt, verification: 'verificado' });

  // Cuotas: ganador, hándicap y total (3 créditos por descarga)
  const odds: OddsQuote[] = [];
  if (keys.odds) {
    try {
      const o = await oaOdds('NBA', keys.odds, keys.oddsRegions, opts.odds);
      if (!o) warnings.push({ level: 'info', source: 'The Odds API', message: 'Cuotas NBA aún no descargadas: pulsa «Actualizar» en la sección NBA.' });
      else {
        const byNick = (h: string, a: string, at: string) => games.find((g) => g.status !== 'finalizado' && nick(teams[g.homeId]?.name ?? '') === nick(h) && nick(teams[g.awayId]?.name ?? '') === nick(a) && Math.abs(new Date(g.datetime).getTime() - new Date(at).getTime()) < 36 * 3600e3);
        let unmatched = 0;
        for (const ev of o.data) {
          const g = byNick(ev.home_team, ev.away_team, ev.commence_time);
          if (!g) { unmatched++; continue; }
          odds.push(...nbaQuotes(ev, g.id, o.fetchedAt));
        }
        sources.push({ name: `The Odds API — NBA (${new Set(odds.map((x) => x.fixtureId)).size} partidos con cuotas)`, url: 'https://the-odds-api.com', fetchedAt: o.fetchedAt, verification: 'verificado' });
        if (unmatched) warnings.push({ level: 'info', source: 'The Odds API', message: `${unmatched} partido(s) con cuotas sin emparejar (no se usan).` });
      }
    } catch (e) {
      warnings.push({ level: 'warn', source: 'The Odds API', message: `NBA: ${(e as Error).message}` });
    }
  }
  // Jugadores: registro partido a partido de toda la temporada (nba.com, una petición; se renueva cada 30 min)
  const players: Record<string, NbaPlayer> = {};
  try {
    const st = await nbaPlayerLogs(season, opts.force ? 10 : 30, false, now);
    const byAbbr = new Map(Object.values(teams).map((x) => [x.abbr, x.id]));
    const byNick = new Map(Object.values(teams).map((x) => [nick(x.name), x.id]));
    let skipped = 0;
    for (const r of [...st.rows].sort((a, b) => a.date.localeCompare(b.date))) {
      const team = byAbbr.get(r.teamAbbr) ?? byNick.get(nick(r.teamName));
      const opp = byAbbr.get(r.matchup.trim().split(' ').pop() ?? '');
      if (!team || !opp) { skipped++; continue; }
      const p = (players[r.playerId] ??= { id: r.playerId, name: r.name, teamId: team, logs: [] });
      p.teamId = team; // el equipo del último partido (traspasos)
      p.logs.push([r.date, opp, r.matchup.includes(' vs. ') ? 1 : 0, Math.round(r.min * 10) / 10, r.pts, r.reb, r.ast, r.fg3m]);
    }
    sources.push({ name: `nba.com — ${st.rows.length} registros jugador-partido de ${Object.keys(players).length} jugadores${st.stale ? ' (copia guardada: nba.com no responde)' : ''}`, url: 'https://www.nba.com/stats', fetchedAt: st.fetchedAt, verification: st.stale ? 'no_verificado' : 'verificado' });
    if (st.stale) warnings.push({ level: 'warn', source: 'nba.com', message: 'nba.com no ha respondido: se usan las últimas estadísticas de jugadores guardadas.' });
    if (skipped) warnings.push({ level: 'info', source: 'nba.com', message: `${skipped} registros de jugadores sin equipo reconocido (no se usan).` });
  } catch (e) {
    warnings.push({ level: 'warn', source: 'nba.com', message: `Estadísticas de jugadores no disponibles: ${(e as Error).message.slice(0, 120)}` });
  }

  // Cuotas de jugadores ya cargadas (bajo demanda) de partidos aún no terminados
  const propStore = readJsonFile<PropsStore>('nba_props.json', {});
  const props: OddsQuote[] = [];
  const loaded: Record<string, string> = {};
  const unmatchedNames = new Set<string>();
  for (const [gid, x] of Object.entries(propStore)) {
    const g = games.find((y) => y.id === gid);
    if (!g || g.status !== 'programado') continue;
    const r = propQuotes(x.data, gid, x.fetchedAt, Object.values(players).filter((p) => p.teamId === g.homeId || p.teamId === g.awayId));
    props.push(...r.quotes);
    r.unmatched.forEach((n) => unmatchedNames.add(n));
    loaded[gid] = x.fetchedAt;
  }
  if (unmatchedNames.size) warnings.push({ level: 'info', source: 'The Odds API', message: `Cuotas de ${unmatchedNames.size} jugador(es) sin emparejar con nba.com (no se usan): ${[...unmatchedNames].slice(0, 6).join(', ')}${unmatchedNames.size > 6 ? '…' : ''}` });
  warnings.push({ level: 'info', source: 'Cobertura', message: 'Sin parte oficial de lesiones: un jugador que no jugó el último partido de su equipo se descarta; aun así, confirma que juega antes de apostar. La confianza máxima es «media».' });
  const ds: NbaDataset = {
    generatedAt: now.toISOString(), season, teams, games, odds, sources, warnings, players, props,
    propsMeta: { costPerGame: propCost(keys.oddsRegions), remaining: oddsQuota.remaining, loaded },
  };
  writeJsonFile('nba_snapshot.json', ds);
  return ds;
}

/**
 * Carga bajo demanda las cuotas de jugadores de unos partidos (4 créditos por partido con una región).
 * Nunca baja de `minReserve` créditos restantes.
 */
export async function loadNbaProps(keys: NbaKeys, gameIds: string[], minReserve = 20): Promise<{ ds: NbaDataset; loaded: number; skipped: string[] }> {
  if (!keys.odds) throw new Error('Falta ODDS_API_KEY en .env');
  const ds0 = latest ?? (await refreshNba(keys, { force: false, odds: 'cache' }));
  const cost = propCost(keys.oddsRegions);
  const store = readJsonFile<PropsStore>('nba_props.json', {});
  // Limpieza: fuera los partidos ya jugados
  for (const gid of Object.keys(store)) if (!ds0.games.some((g) => g.id === gid && g.status === 'programado')) delete store[gid];
  const events = (await oaEvents('NBA', keys.odds)).data;
  const skipped: string[] = [];
  let loaded = 0;
  for (const gid of gameIds) {
    const g = ds0.games.find((x) => x.id === gid && x.status === 'programado');
    const label = g ? `${ds0.teams[g.awayId]?.abbr} @ ${ds0.teams[g.homeId]?.abbr}` : gid;
    if (!g) { skipped.push(`${label}: partido no disponible`); continue; }
    if (oddsQuota.remaining !== undefined && oddsQuota.remaining - cost < minReserve) { skipped.push(`${label}: quedan ${oddsQuota.remaining} créditos (reserva mínima ${minReserve})`); continue; }
    const e = events.find((x) => nick(x.home_team) === nick(ds0.teams[g.homeId]?.name ?? '') && nick(x.away_team) === nick(ds0.teams[g.awayId]?.name ?? '') && Math.abs(new Date(x.commence_time).getTime() - new Date(g.datetime).getTime()) < 36 * 3600e3);
    if (!e) { skipped.push(`${label}: la casa aún no publica el partido`); continue; }
    const r = await oaEventProps('NBA', e.id, keys.odds, keys.oddsRegions, NBA_PROP_MARKETS);
    store[gid] = { fetchedAt: r.fetchedAt, eventId: e.id, data: r.data };
    if (!r.data.bookmakers?.length) skipped.push(`${label}: aún no hay cuotas de jugadores publicadas`);
    else loaded++;
  }
  writeJsonFile('nba_props.json', store);
  return { ds: await refreshNba(keys, { force: false, odds: 'cache' }), loaded, skipped };
}

/** Actualización automática: datos cada 30 min; cuotas como mucho cada 6 h si hay partidos en 36 h y créditos. */
export async function nbaTick(keys: NbaKeys, reserve: number) {
  if (!keys.bdl) return;
  const stale = !latest || Date.now() - new Date(latest.generatedAt).getTime() >= 30 * 60e3;
  const soon = (latest?.games ?? []).some((g) => g.status === 'programado' && new Date(g.datetime).getTime() - Date.now() < 36 * 3600e3);
  const age = keys.odds ? oddsCacheAgeMin('NBA', keys.odds, keys.oddsRegions) : undefined;
  const budgetOk = oddsQuota.remaining === undefined || oddsQuota.remaining - oddsCostPerComp(keys.oddsRegions) >= reserve;
  // Cuotas NBA como mucho una vez al día (3 créditos): el presupuesto del mes es sobre todo para el fútbol
  const oddsDue = !!keys.odds && soon && (age === undefined || age >= 1200) && budgetOk;
  if (stale || oddsDue) await refreshNba(keys, { force: false, odds: oddsDue ? 'refresh' : 'cache' });
}

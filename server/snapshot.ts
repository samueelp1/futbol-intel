// Construye el Dataset EN VIVO a partir de los proveedores configurados. Nunca inventa datos:
// lo que no aporta ninguna fuente queda vacío y se declara en `coverage` y `warnings`.
import {
  COMPETITION_IDS, isSecondary, type Availability, type CompetitionId, type Dataset, type DataWarning, type Fixture, type MatchRecord,
  type OddsQuote, type Player, type Position, type RefreshSource, type SourceRef, type Team,
} from '../src/types';
import { fdCompetitionMatches, fdStandings, type FdMatch } from './providers/footballData';
import { AF_LEAGUES, AF_RESERVE, afFixturesByDate, afInjuriesByDate, afLineups, afOdds, afOddsFresh, afOddsToSelections, afQuota, afTopScorers, type AfFixture } from './providers/apiFootball';
import { oaEvents, oaOdds, oaScores, oddsCacheAgeMin, oddsQuota, toSelections } from './providers/oddsApi';
import { OP_GROUPS, opFetchAll, opBook, opMarketReport, opScorers, opToSelections, type OpFixture } from './providers/oddsPapi';
import { CO_UK_COMP, CO_UK_DIV, coUkFixtures, coUkSeason, refereeTable, sameReferee, type CoUkRow, type RefereeStats } from './providers/footballDataCoUk';
import { fplBootstrap, fplMatchLogs, fplTeamXg } from './providers/fpl';
import { plPlayerSeason, plSeason } from './providers/premierLeague';
import { laligaSeason, serieASeason } from './providers/leagueStats';
import { leaguePlayers, updateLeagueLogs } from './leagueLogs';
import { fixtureHasPlayers, footPropCost, footPropQuotes, readFootProps, writeFootProps } from './footProps';
import { matchesPlayer } from '../src/lib/names';
import { PLAY_BOOK } from '../src/lib/evaluate';
import { addSecondaryLeagues, secondaryTeamId } from './secondaryLeagues';
import { buildElo } from './elo';
import { BSD_LEAGUES, BSD_URL, bsdAbsence, bsdEvents, bsdLineups, bsdOuts, bsdReferee, bsdStats, bsdTeamPlayers, type BsdEvent } from './providers/bsd';
import { bestTeam, matchFixtures, normName, readJsonFile, teamSimilarity, writeJsonFile } from './util';

export interface Keys {
  footballData?: string;
  apiFootball?: string;
  apiFootballSeason: number;
  odds?: string;
  oddsRegions: string;
  /** OddsPapi (cuotas de Winamax de goles, ambos marcan, córneres…) */
  oddsPapi?: string;
  /** BSD (bajas, alineaciones, resultados, árbitros y estadísticas europeas) */
  bsd?: string;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const LEAGUES: CompetitionId[] = ['PL', 'PD', 'BL1', 'SA', 'FL1'];

type FixtureLog = Record<string, { inicial?: string; previa?: string; alineaciones?: string }>;
export type ManualLineups = Record<string, Partial<Record<'home' | 'away', { starters: string[]; formation?: string; at: string }>>>;
type OddsLog = Record<string, { first: number; firstAt: string; last: number; lastAt: string; /** Winamax España */ es?: boolean }>;

export interface BuildOpts {
  days: number;
  competitions: CompetitionId[];
  /** Fuentes que se vuelven a pedir aunque su caché siga vigente (respetando antigüedades mínimas). */
  force: Set<RefreshSource>;
  /** Competiciones cuyas cuotas se pueden descargar en esta ejecución (el resto sale de la caché). */
  oddsRefresh: CompetitionId[];
  /** Partido concreto cuya alineación se consulta aunque falten hasta 3 h (revisión manual). */
  lineupFixtureId?: string;
}

/** Partido de Europa League guardado entre ejecuciones (nombres tal como los da la casa). */
interface CupStored { comp: CompetitionId; kickoff: string; home: string; away: string; score?: { home: number; away: number } }

export async function buildLiveSnapshot(keys: Keys, opts: BuildOpts): Promise<Dataset> {
  const now = new Date();
  const nowIso = now.toISOString();
  const warnings: DataWarning[] = [];
  const sources: SourceRef[] = [];
  const teams: Record<string, Team> = {};
  const fixtures: Fixture[] = [];
  const players: Player[] = [];
  const availability: Availability[] = [];
  const odds: OddsQuote[] = [];
  /** Cuotas de bet365/bwin (gratis): se añaden al final como comparación (no son la casa de referencia) */
  const extra: OddsQuote[] = [];
  const pushBook = (fx: Fixture, selectionId: string, price: number | undefined, bookmaker: string, fetchedAt: string) => {
    if (price && price > 1 && fx.status === 'programado') extra.push({ fixtureId: fx.id, selectionId, price, bookmaker, fetchedAt, verification: 'verificado', reference: false });
  };
  if (!keys.footballData) throw new Error('Falta FOOTBALL_DATA_KEY: es la fuente base del calendario y los resultados en modo en vivo.');

  // ---------- 1) football-data.org: temporada completa (resultados pasados + próximos N días) y clasificaciones ----------
  const horizon = now.getTime() + opts.days * 86400e3;
  const allMatches: (FdMatch & { comp: CompetitionId })[] = [];
  const rankOf = new Map<number, { rank: number; size: number; pts: number; played: number; gd: number; gf?: number; ga?: number; league: CompetitionId }>();
  // Copa del Rey y Europa League no están en el plan gratuito de football-data.org: su calendario sale de The Odds API
  for (const c of opts.competitions.filter((x) => x !== 'CDR' && x !== 'EL' && !isSecondary(x))) {
    try {
      const r = await fdCompetitionMatches(c, keys.footballData, opts.force.has('partidos'));
      // Solo partidos jugados o dentro del horizonte; el resto del calendario de la temporada se descarta
      allMatches.push(...r.data.matches.filter((m) => new Date(m.utcDate).getTime() <= horizon).map((m) => ({
        // Con prórroga, el marcador que cuenta es el de los 90 minutos
        ...m, comp: c, ...(m.score.regularTime && m.score.regularTime.home !== null ? { score: { ...m.score, fullTime: m.score.regularTime } } : {}),
      })));
      sources.push({ name: `football-data.org — partidos ${c}`, url: 'https://www.football-data.org', fetchedAt: r.fetchedAt, verification: 'verificado' });
    } catch (e) {
      warnings.push({ level: 'error', source: 'football-data.org', message: `${c}: ${(e as Error).message}${c === 'EL' ? ' (la Europa League no está incluida en el plan gratuito)' : ''}` });
    }
  }
  for (const c of LEAGUES.filter((x) => opts.competitions.includes(x))) {
    try {
      const r = await fdStandings(c, keys.footballData, opts.force.has('clasificaciones'));
      const table = r.data.standings.find((s) => s.type === 'TOTAL')?.table ?? [];
      for (const row of table) rankOf.set(row.team.id, { rank: row.position, size: table.length, pts: row.points, played: row.playedGames, gd: row.goalDifference, gf: row.goalsFor, ga: row.goalsAgainst, league: c });
      sources.push({ name: `football-data.org — clasificación ${c}`, url: 'https://www.football-data.org', fetchedAt: r.fetchedAt, verification: 'verificado' });
    } catch (e) {
      warnings.push({ level: 'warn', source: 'football-data.org', message: `Clasificación ${c}: ${(e as Error).message}` });
    }
  }
  const tid = (id: number) => `FD-T-${id}`;
  const ensureTeam = (t: FdMatch['homeTeam'], comp: CompetitionId) => {
    const id = tid(t.id);
    const st = rankOf.get(t.id);
    if (!teams[id]) {
      teams[id] = {
        id, name: t.name, short: t.shortName || t.name, crest: t.crest, leagueId: st?.league ?? comp, competitions: [],
        rank: st?.rank, leagueSize: st?.size, points: st?.pts, played: st?.played, goalDiff: st?.gd, context: [], recent: [],
        season: st && st.gf !== undefined && st.ga !== undefined ? { played: st.played, gf: st.gf, ga: st.ga } : undefined,
        source: { name: 'football-data.org', fetchedAt: nowIso, verification: 'verificado' },
      };
    }
    if (!teams[id].competitions.includes(comp)) teams[id].competitions.push(comp);
    return id;
  };
  const finished = allMatches.filter((m) => m.status === 'FINISHED' && m.score.fullTime.home !== null).sort((a, b) => b.utcDate.localeCompare(a.utcDate));
  for (const m of allMatches) { ensureTeam(m.homeTeam, m.comp); ensureTeam(m.awayTeam, m.comp); }

  // ---------- 1b) football-data.co.uk: tiros, córneres, faltas y tarjetas de cada partido jugado (gratis) ----------
  const statsOf = new Map<number, CoUkRow>();
  const coUkRows: Partial<Record<CompetitionId, CoUkRow[]>> = {};
  for (const c of LEAGUES.filter((x) => opts.competitions.includes(x))) {
    try {
      const r = await coUkSeason(c, opts.force.has('partidos'));
      if (!r) continue;
      coUkRows[c] = r.rows;
      const pairs = matchFixtures(r.rows, finished.filter((m) => m.comp === c), (row) => ({ home: row.home, away: row.away, at: `${row.date}T15:00:00Z` }), (m) => ({ home: m.homeTeam.name, away: m.awayTeam.name, at: m.utcDate }));
      for (const [row, m] of pairs) statsOf.set(m.id, row);
      sources.push({ name: `football-data.co.uk — estadísticas ${CO_UK_DIV[c]} (${pairs.size} partidos)`, url: 'https://www.football-data.co.uk', fetchedAt: r.fetchedAt, verification: 'verificado' });
      const unmatched = r.rows.length - pairs.size;
      if (unmatched > 3) warnings.push({ level: 'info', source: 'football-data.co.uk', message: `${c}: ${unmatched} partidos del CSV sin emparejar con seguridad (no se usan).` });
    } catch (e) {
      warnings.push({ level: 'warn', source: 'football-data.co.uk', message: `${c}: ${(e as Error).message}` });
    }
  }
  // ---------- 1b-bis) BSD: calendario y resultados de todas las competiciones; estadísticas (con xG) de Champions y Europa
  // League y de los partidos de liga que el CSV todavía no trae (se actualiza solo ~2 veces por semana) ----------
  const bsdEv: Partial<Record<CompetitionId, BsdEvent[]>> = {};
  let bsdElStats = new Map<number, CoUkRow>();
  if (keys.bsd) {
    const seasonStart = `${now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1}-09-01`;
    let nStats = 0;
    for (const c of opts.competitions.filter((x) => BSD_LEAGUES[x])) {
      try {
        const euro = c === 'CL' || c === 'EL';
        const r = await bsdEvents(c, euro ? seasonStart : ymd(new Date(now.getTime() - 12 * 86400e3)), ymd(new Date(horizon)), keys.bsd);
        bsdEv[c] = r.events;
        sources.push({ name: `BSD — partidos ${c}`, url: BSD_URL, fetchedAt: r.fetchedAt, verification: 'contrastado' });
        if (isSecondary(c)) continue;
        const done = r.events.filter((e) => e.status === 'finished');
        if (c === 'EL') { bsdElStats = await bsdStats(done, keys.bsd); nStats += bsdElStats.size; continue; }
        const pairs = matchFixtures(done, finished.filter((m) => m.comp === c && !statsOf.has(m.id)), (e) => ({ home: e.home_team, away: e.away_team, at: e.event_date }), (m) => ({ home: m.homeTeam.name, away: m.awayTeam.name, at: m.utcDate }));
        const st = await bsdStats([...pairs.keys()], keys.bsd);
        for (const [e, m] of pairs) { const row = st.get(e.id); if (row) { statsOf.set(m.id, row); nStats++; } }
      } catch (e) {
        warnings.push({ level: 'warn', source: 'BSD', message: `${c}: ${(e as Error).message}` });
      }
    }
    if (nStats) sources.push({ name: `BSD — tiros, córneres y xG de ${nStats} partidos (Europa y últimas jornadas)`, url: BSD_URL, fetchedAt: nowIso, verification: 'verificado' });
  }
  /** Córneres de un partido jugado (para liquidar apuestas de córneres) */
  const cornersOf = (fdId: number) => { const r = statsOf.get(fdId) as unknown as { hc?: number; ac?: number } | undefined; return r && r.hc !== undefined && r.ac !== undefined ? { home: r.hc, away: r.ac } : undefined; };
  /** Tiros totales y marcador al descanso (liquidan los mercados de tiros y de partes) */
  const shotsOf = (fdId: number) => { const r = statsOf.get(fdId); return r?.hs !== undefined && r.as !== undefined ? { home: r.hs, away: r.as } : undefined; };
  const htOf = (m: FdMatch) => (m.status === 'FINISHED' && m.score.halfTime.home !== null && m.score.halfTime.away !== null ? { home: m.score.halfTime.home, away: m.score.halfTime.away } : undefined);
  // ---------- 1c) xG y xGA por partido: football-data.co.uk (5 grandes ligas) y, en la Premier, el Fantasy para lo que aún no esté ----------
  const xgOf = new Map<number, { h: number; a: number }>();
  for (const [id, r] of statsOf) if (r.hxg !== undefined && r.axg !== undefined) xgOf.set(id, { h: r.hxg, a: r.axg });
  const xgComps = new Map<CompetitionId, number>();
  for (const m of finished) if (xgOf.has(m.id)) xgComps.set(m.comp, (xgComps.get(m.comp) ?? 0) + 1);
  if (opts.competitions.includes('PL')) {
    try {
      const x = await fplTeamXg(opts.force.has('partidos'));
      const pairs = matchFixtures(x.rows, finished.filter((m) => m.comp === 'PL'), (r) => ({ home: r.home, away: r.away, at: r.at }), (m) => ({ home: m.homeTeam.name, away: m.awayTeam.name, at: m.utcDate }));
      for (const [r, m] of pairs) if (!xgOf.has(m.id)) { xgOf.set(m.id, { h: r.hxg, a: r.axg }); xgComps.set('PL', (xgComps.get('PL') ?? 0) + 1); }
      sources.push({ name: `Fantasy Premier League — xG de ${pairs.size} partidos (${x.gameweeks} jornadas)`, url: 'https://fantasy.premierleague.com', fetchedAt: x.fetchedAt, verification: 'verificado' });
      if (x.skippedDouble) warnings.push({ level: 'info', source: 'Fantasy Premier League', message: `${x.skippedDouble} partido(s) de jornadas dobles sin xG (no se puede repartir por partido).` });
    } catch (e) {
      warnings.push({ level: 'warn', source: 'Fantasy Premier League', message: `xG: ${(e as Error).message}` });
    }
  }
  for (const t of Object.values(teams)) {
    const fdId = Number(t.id.replace('FD-T-', ''));
    const recs: MatchRecord[] = [];
    for (const m of finished) {
      const home = m.homeTeam.id === fdId;
      if (!home && m.awayTeam.id !== fdId) continue;
      const opp = home ? m.awayTeam : m.homeTeam;
      const oppSt = rankOf.get(opp.id);
      recs.push({
        date: m.utcDate.slice(0, 10), competition: m.comp, opponentId: tid(opp.id), opponentName: opp.name,
        opponentRank: oppSt && oppSt.league === t.leagueId ? oppSt.rank : undefined, home,
        gf: (home ? m.score.fullTime.home : m.score.fullTime.away) as number, ga: (home ? m.score.fullTime.away : m.score.fullTime.home) as number,
        htGf: (home ? m.score.halfTime.home : m.score.halfTime.away) ?? undefined, htGa: (home ? m.score.halfTime.away : m.score.halfTime.home) ?? undefined,
        ...statsFor(statsOf.get(m.id), home),
        ...(xgOf.has(m.id) ? { xg: home ? xgOf.get(m.id)!.h : xgOf.get(m.id)!.a, xga: home ? xgOf.get(m.id)!.a : xgOf.get(m.id)!.h } : {}),
      });
      if (recs.length >= 10) break;
    }
    t.recent = recs;
    if (t.rank !== undefined && t.leagueSize) {
      const s = t.leagueSize;
      t.objective = t.rank <= 4 ? 'Zona de Champions (según clasificación actual)' : t.rank <= 7 ? 'Zona europea (según clasificación actual)' : t.rank > s - 3 ? 'Descenso: lucha por la permanencia' : 'Mitad de tabla';
    }
    if (recs.length < 8) t.context.push(`Solo ${recs.length} partidos recientes en las competiciones consultadas (muestra limitada).`);
  }

  // ---------- 2) Calendario próximo ----------
  const fxLog = readJsonFile<FixtureLog>('fixtureLog.json', {});
  const upcoming = allMatches.filter((m) => new Date(m.utcDate).getTime() >= now.getTime() - 3 * 3600e3 && ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'FINISHED', 'POSTPONED'].includes(m.status));
  for (const m of upcoming) {
    const id = `FD-${m.id}`;
    const homeId = tid(m.homeTeam.id), awayId = tid(m.awayTeam.id);
    const prevMatch = (teamFd: number) => finished.find((x) => (x.homeTeam.id === teamFd || x.awayTeam.id === teamFd) && x.utcDate < m.utcDate);
    const count21 = (teamFd: number) => finished.filter((x) => (x.homeTeam.id === teamFd || x.awayTeam.id === teamFd) && new Date(m.utcDate).getTime() - new Date(x.utcDate).getTime() < 21 * 86400e3 && x.utcDate < m.utcDate).length;
    const rest = (teamFd: number) => { const p = prevMatch(teamFd); return p ? Math.floor((new Date(m.utcDate).getTime() - new Date(p.utcDate).getTime()) / 86400e3) : undefined; };
    const log = (fxLog[id] ??= {});
    log.inicial ??= nowIso;
    const hoursTo = (new Date(m.utcDate).getTime() - now.getTime()) / 3.6e6;
    if (hoursTo <= 48 && hoursTo > -2) log.previa = nowIso;
    const ref = m.referees?.find((r) => r.type === 'REFEREE');
    fixtures.push({
      id, competition: m.comp, kickoff: m.utcDate, homeId, awayId, stage: m.matchday ? `Jornada ${m.matchday}` : m.stage,
      status: m.status === 'FINISHED' ? 'finalizado' : m.status === 'POSTPONED' ? 'aplazado' : m.status === 'IN_PLAY' || m.status === 'PAUSED' ? 'en_juego' : 'programado',
      score: m.score.fullTime.home !== null ? { home: m.score.fullTime.home as number, away: m.score.fullTime.away as number } : undefined,
      corners: cornersOf(m.id), shots: shotsOf(m.id), ht: htOf(m),
      restDaysHome: rest(m.homeTeam.id), restDaysAway: rest(m.awayTeam.id), matchesLast21Home: count21(m.homeTeam.id), matchesLast21Away: count21(m.awayTeam.id),
      referee: ref ? { name: ref.name, source: { name: 'football-data.org', fetchedAt: nowIso, verification: 'verificado' } } : undefined,
      updates: log, lineups: { home: { teamId: homeId, status: 'sin_datos', starters: [] }, away: { teamId: awayId, status: 'sin_datos', starters: [] } },
      sources: [{ name: 'football-data.org', fetchedAt: nowIso, verification: 'verificado' }],
    });
  }
  // Partidos finalizados recientes (para liquidar el histórico automáticamente)
  for (const m of finished.filter((x) => now.getTime() - new Date(x.utcDate).getTime() < 10 * 86400e3)) {
    const id = `FD-${m.id}`;
    if (fixtures.some((f) => f.id === id)) continue;
    fixtures.push({ id, competition: m.comp, kickoff: m.utcDate, homeId: tid(m.homeTeam.id), awayId: tid(m.awayTeam.id), status: 'finalizado', score: { home: m.score.fullTime.home as number, away: m.score.fullTime.away as number }, corners: cornersOf(m.id), shots: shotsOf(m.id), ht: htOf(m), updates: fxLog[id] ?? {}, sources: [{ name: 'football-data.org', fetchedAt: nowIso, verification: 'verificado' }] });
  }

  // ---------- 2-bis) Ligas secundarias (solo los equipos elegidos; solo para completar combinadas) ----------
  await addSecondaryLeagues({
    comps: opts.competitions.filter(isSecondary), teams, fixtures, warnings, sources, oddsKey: keys.odds, now, horizon,
    force: opts.force.has('partidos'), fxLog,
  });

  // ---------- 2a) Copa del Rey: calendario a partir de los eventos con cuotas de The Odds API ----------
  if (keys.odds && opts.competitions.includes('CDR')) {
    try {
      const r = await oaOdds('CDR', keys.odds, keys.oddsRegions, opts.oddsRefresh.includes('CDR') || oddsCacheAgeMin('CDR', keys.odds, keys.oddsRegions) === undefined ? 'refresh' : 'cache');
      const candidates = Object.values(teams).filter((t) => t.leagueId === 'PD' || t.competitions.includes('PD'));
      const teamFor = (name: string): string => {
        const known = bestTeam(name, candidates, (t) => t.name);
        if (known) { if (!known.competitions.includes('CDR')) known.competitions.push('CDR'); return known.id; }
        // Equipo de categoría inferior: sin datos en las fuentes conectadas
        const id = `CDR-T-${normName(name).replace(/\s+/g, '-')}`;
        teams[id] ??= { id, name, short: name, leagueId: 'CDR', competitions: ['CDR'], recent: [], context: ['Equipo sin datos en las fuentes conectadas (categoría inferior): solo se muestran las cuotas del mercado.'], source: { name: 'The Odds API', fetchedAt: r?.fetchedAt ?? nowIso, verification: 'verificado' } };
        return id;
      };
      for (const ev of r?.data ?? []) {
        const t = new Date(ev.commence_time).getTime();
        if (t < now.getTime() - 3 * 3600e3 || t > horizon) continue;
        const id = `OA-${ev.id}`;
        if (fixtures.some((f) => f.id === id)) continue;
        const log = (fxLog[id] ??= {});
        log.inicial ??= nowIso;
        if ((t - now.getTime()) / 3.6e6 <= 48) log.previa = nowIso;
        const homeId = teamFor(ev.home_team), awayId = teamFor(ev.away_team);
        fixtures.push({
          id, competition: 'CDR', kickoff: ev.commence_time, homeId, awayId, stage: 'Copa del Rey', status: t <= now.getTime() ? 'en_juego' : 'programado',
          updates: log, lineups: { home: { teamId: homeId, status: 'sin_datos', starters: [] }, away: { teamId: awayId, status: 'sin_datos', starters: [] } },
          sources: [{ name: 'The Odds API (calendario de la Copa)', fetchedAt: r?.fetchedAt ?? nowIso, verification: 'no_verificado', note: 'football-data.org no incluye la Copa del Rey en el plan gratuito' }],
        });
      }
    } catch (e) {
      warnings.push({ level: 'warn', source: 'The Odds API', message: `Copa del Rey: ${(e as Error).message}` });
    }
  }

  // ---------- 2c) Europa League: calendario de la lista de eventos de The Odds API (gratis, no gasta créditos) ----------
  // football-data.org no la incluye en el plan gratuito. Los partidos se guardan en cupFixtures.json para poder liquidarlos
  // cuando API-Football dé el resultado (la casa retira el evento al terminar).
  const cupStore = readJsonFile<Record<string, CupStored>>('cupFixtures.json', {});
  if (keys.odds && opts.competitions.includes('EL')) {
    const nameKey = (n: string) => normName(n).replace(/\s+/g, '-');
    // Equipos que ya conocemos (ligas principales y secundarias): con su forma reciente el modelo puede calcular
    const known = Object.values(teams).filter((t) => !/^(CDR|EL)-T-/.test(t.id));
    const teamFor = (name: string, fetchedAt: string): string => {
      const k = bestTeam(name, known, (t) => t.name, 0.8);
      if (k) { if (!k.competitions.includes('EL')) k.competitions.push('EL'); return k.id; }
      const id = `EL-T-${nameKey(name)}`;
      teams[id] ??= { id, name, short: name, leagueId: 'EL', competitions: ['EL'], recent: [], context: ['Equipo de una liga que no descargamos: sin datos propios, solo se muestran las cuotas del mercado (no entra en las apuestas).'], source: { name: 'The Odds API', fetchedAt, verification: 'verificado' } };
      return id;
    };
    try {
      const ev = await oaEvents('EL', keys.odds);
      for (const e of ev.data) {
        const t = new Date(e.commence_time).getTime();
        if (t < now.getTime() - 3 * 3600e3 || t > horizon) continue;
        const prev = cupStore[`OA-${e.id}`];
        cupStore[`OA-${e.id}`] = { comp: 'EL', kickoff: e.commence_time, home: e.home_team, away: e.away_team, score: prev?.score };
      }
      sources.push({ name: 'The Odds API — calendario de la Europa League', url: 'https://the-odds-api.com', fetchedAt: ev.fetchedAt, verification: 'verificado' });
    } catch (e) {
      warnings.push({ level: 'warn', source: 'The Odds API', message: `Europa League (calendario): ${(e as Error).message}` });
    }
    // Resultados: si hay partidos terminados (inicio hace más de 2 h 15 min y menos de 3 días) sin resultado, se piden a
    // The Odds API (2 créditos; API-Football, la otra fuente, puede fallar). Fase de liga: sin prórroga, el resultado
    // final es el de los 90 minutos.
    const ended = Object.values(cupStore).filter((c) => {
      const t = new Date(c.kickoff).getTime();
      return c.comp === 'EL' && !c.score && now.getTime() - t > 2.25 * 3600e3 && now.getTime() - t < 3 * 86400e3;
    });
    if (ended.length && (oddsQuota.remaining ?? 100) >= 20) {
      try {
        const sc = await oaScores('EL', keys.odds);
        let n = 0;
        for (const g of sc.data) {
          const c = cupStore[`OA-${g.id}`];
          if (!c || c.score || !g.completed || !g.scores) continue;
          const h = Number(g.scores.find((x) => x.name === g.home_team)?.score), a = Number(g.scores.find((x) => x.name === g.away_team)?.score);
          if (!Number.isInteger(h) || !Number.isInteger(a)) continue;
          c.score = { home: h, away: a };
          n++;
        }
        sources.push({ name: `The Odds API — resultados de la Europa League${n ? ` (${n} nuevos)` : ''}`, url: 'https://the-odds-api.com', fetchedAt: sc.fetchedAt, verification: 'verificado' });
      } catch (e) {
        warnings.push({ level: 'warn', source: 'The Odds API', message: `Europa League (resultados): ${(e as Error).message}` });
      }
    }
    // Partidos guardados: próximos, en juego o terminados hace < 10 días (para liquidar el histórico)
    for (const [id, c] of Object.entries(cupStore)) {
      if (c.comp !== 'EL') continue;
      const t = new Date(c.kickoff).getTime();
      if (now.getTime() - t > 10 * 86400e3) { delete cupStore[id]; continue; }
      if (t > horizon || fixtures.some((f) => f.id === id)) continue;
      // Sin resultado: «en juego» hasta 30 h después del inicio; luego se deja de mostrar (no se inventa nada)
      if (!c.score && now.getTime() - t > 30 * 3600e3) continue;
      const homeId = teamFor(c.home, nowIso), awayId = teamFor(c.away, nowIso);
      const log = (fxLog[id] ??= {});
      log.inicial ??= nowIso;
      const hoursTo = (t - now.getTime()) / 3.6e6;
      if (hoursTo <= 48 && hoursTo > -2) log.previa = nowIso;
      fixtures.push({
        id, competition: 'EL', kickoff: c.kickoff, homeId, awayId, stage: 'Europa League', status: c.score ? 'finalizado' : t > now.getTime() ? 'programado' : 'en_juego',
        score: c.score,
        updates: log, lineups: { home: { teamId: homeId, status: 'sin_datos', starters: [] }, away: { teamId: awayId, status: 'sin_datos', starters: [] } },
        sources: [{ name: 'The Odds API (calendario de la Europa League)', fetchedAt: nowIso, verification: 'no_verificado', note: 'football-data.org no incluye la Europa League en el plan gratuito; resultado de API-Football o The Odds API' }],
      });
    }
  }

  // ---------- 2d) Partidos de Europa League ya jugados (BSD): cuentan en la forma, el descanso y la carga de cada equipo ----------
  const elDone = (bsdEv.EL ?? []).filter((e) => e.status === 'finished' && e.home_score !== null && e.away_score !== null).sort((a, b) => b.event_date.localeCompare(a.event_date));
  if (elDone.length) {
    const pool = Object.values(teams).filter((t) => !/^(CDR|EL)-T-/.test(t.id));
    const elDates = new Map<string, string[]>();
    const memo = new Map<string, Team | undefined>();
    const find = (n: string) => { if (!memo.has(n)) memo.set(n, bestTeam(n, pool, (t) => t.name, 0.8)); return memo.get(n); };
    for (const e of elDone) {
      const h = find(e.home_team), a = find(e.away_team);
      const row = bsdElStats.get(e.id);
      for (const [t, opp, oppName, home] of [[h, a, e.away_team, true], [a, h, e.home_team, false]] as const) {
        if (!t) continue;
        elDates.set(t.id, [...(elDates.get(t.id) ?? []), e.event_date]);
        t.recent.push({
          date: e.event_date.slice(0, 10), competition: 'EL', opponentId: opp?.id ?? `EL-T-${normName(oppName).replace(/\s+/g, '-')}`, opponentName: opp?.name ?? oppName, home,
          gf: (home ? e.home_score : e.away_score) as number, ga: (home ? e.away_score : e.home_score) as number, ...statsFor(row, home),
          ...(row?.hxg !== undefined && row.axg !== undefined ? { xg: home ? row.hxg : row.axg, xga: home ? row.axg : row.hxg } : {}),
        });
      }
    }
    for (const id of elDates.keys()) teams[id].recent = teams[id].recent.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
    for (const f of fixtures.filter((x) => x.status === 'programado')) {
      const ko = new Date(f.kickoff).getTime();
      const fix = (teamId: string, rest?: number, load?: number) => {
        const ds = (elDates.get(teamId) ?? []).map((d) => new Date(d).getTime()).filter((d) => d < ko);
        if (!ds.length) return { rest, load };
        const r = Math.floor((ko - Math.max(...ds)) / 86400e3);
        return { rest: rest === undefined ? r : Math.min(rest, r), load: (load ?? 0) + ds.filter((d) => ko - d < 21 * 86400e3).length };
      };
      const h = fix(f.homeId, f.restDaysHome, f.matchesLast21Home), a = fix(f.awayId, f.restDaysAway, f.matchesLast21Away);
      f.restDaysHome = h.rest; f.matchesLast21Home = h.load; f.restDaysAway = a.rest; f.matchesLast21Away = a.load;
    }
  }

  // ---------- 2b) Fantasy Premier League: jugadores (xG, xA, minutos...) y bajas oficiales de la Premier ----------
  let injuriesOk = false, lineupsOk = false, playersOk = false;
  if (opts.competitions.includes('PL')) {
    try {
      const r = await fplBootstrap(opts.force.has('lesiones'));
      const plTeams = Object.values(teams).filter((t) => t.competitions.includes('PL'));
      const teamOf = new Map<number, Team | undefined>(r.data.teams.map((ft) => [ft.id, bestTeam(ft.name, plTeams, (t) => t.name)]));
      const POS: Record<number, Position> = { 1: 'GK', 2: 'DF', 3: 'MF', 4: 'FW' };
      const src: SourceRef = { name: 'Fantasy Premier League (Premier League oficial)', url: 'https://fantasy.premierleague.com', fetchedAt: r.fetchedAt, verification: 'verificado' };
      for (const el of r.data.elements) {
        const team = teamOf.get(el.team);
        if (!team || (el.minutes === 0 && el.status === 'a')) continue;
        const first = el.first_name.split(' ')[0];
        const name = el.web_name.toLowerCase().includes(first.toLowerCase()) ? el.web_name : `${first} ${el.web_name}`;
        const played = team.played ?? team.recent.length ?? 1;
        const chance = el.chance_of_playing_next_round;
        const startShare = played ? Math.min(1, el.starts / played) : 0;
        const gk = el.element_type === 1;
        players.push({
          id: `FPL-${el.id}`, name, aliases: [`${el.first_name} ${el.second_name}`, el.web_name], teamId: team.id, position: POS[el.element_type] ?? 'MF',
          apps: el.starts, starts: el.starts, minutes: el.minutes, goals: el.goals_scored, xg: Number(el.expected_goals) || 0,
          assists: el.assists, xa: Number(el.expected_assists) || 0, yellow: el.yellow_cards, red: el.red_cards,
          ...(gk ? { saves: el.saves, cleanSheets: el.clean_sheets, savePct: el.saves + el.goals_conceded > 0 ? el.saves / (el.saves + el.goals_conceded) : undefined } : {}),
          penaltyTaker: el.penalties_order === 1,
          // Titularidad ESTIMADA: proporción de titularidades × probabilidad de estar disponible (no es el XI)
          startProb: el.minutes > 0 ? +Math.min(0.97, startShare * (chance === null ? 1 : chance / 100)).toFixed(2) : undefined,
          startProbEstimated: true,
          minutesIfStart: el.starts ? Math.max(55, Math.min(90, Math.round(el.minutes / el.starts))) : 75,
          source: src,
        });
        // Disponibilidad oficial: lesionado, sancionado o en duda
        if (['i', 's', 'd'].includes(el.status) && el.minutes > 0) {
          const type: Availability['type'] = el.status === 's' ? 'sancion' : el.status === 'i' ? 'lesion' : 'duda';
          const status: Availability['status'] = el.status === 's' ? 'confirmado' : el.status === 'i' ? 'no_disponible' : chance !== null && chance <= 25 ? 'muy_probable' : 'duda';
          availability.push({
            id: `FPL-I-${el.id}`, playerId: `FPL-${el.id}`, playerName: name, teamId: team.id, type, status,
            detail: `${el.news || (type === 'sancion' ? 'Sancionado' : 'Lesionado')}${chance !== null ? ` (probabilidad de jugar: ${chance} %)` : ''}`,
            impactAttack: 0, impactDefence: 0, impactText: '', marketsAffected: [],
            source: { ...src, publishedAt: el.news_added ?? undefined },
          });
        }
      }
      playersOk = players.length > 0;
      injuriesOk = true;
      sources.push({ ...src, name: `Fantasy Premier League — ${players.length} jugadores de la Premier` });
      const byFpl = new Map(players.filter((p) => p.id.startsWith('FPL-')).map((p) => [Number(p.id.slice(4)), p]));

      // Partido a partido (FPL): titularidad reciente, minutos como titular y últimos 5 partidos.
      // Validado fuera de muestra (temporada 2026-27): ponderar los partidos recientes (×0,65 por partido hacia atrás)
      // predice la titularidad mejor que la proporción de toda la temporada (log-loss 0,539 frente a 0,591).
      try {
        const ml = await fplMatchLogs(opts.force.has('lesiones'));
        const byEl = new Map<number, typeof ml.logs>();
        for (const l of ml.logs) byEl.set(l.element, [...(byEl.get(l.element) ?? []), l]);
        const bootEl = new Map(r.data.elements.map((e) => [e.id, e]));
        for (const [el, p] of byFpl) {
          const e = bootEl.get(el)!;
          const L = (byEl.get(el) ?? []).sort((a, b) => a.at.localeCompare(b.at));
          const tf = ml.teamFixtures.get(e.team) ?? [];
          if (!tf.length) continue;
          p.logs = L.map((l) => [l.at, teamOf.get(l.opp)?.id ?? '', l.home ? 1 : 0, l.min, l.start ? 1 : 0, l.goals, l.assists, l.yellow]);
          const byFx = new Map(L.map((l) => [l.fixture, l]));
          let w = 0, sw = 0;
          tf.forEach((f, i) => { const wi = Math.pow(0.65, tf.length - 1 - i); w += wi; sw += wi * (byFx.get(f.id)?.start ? 1 : 0); });
          p.last5Minutes = tf.slice(-5).map((f) => byFx.get(f.id)?.min ?? 0);
          const startsMin = L.filter((l) => l.start).slice(-6).map((l) => l.min);
          if (startsMin.length) p.minutesIfStart = Math.max(55, Math.min(90, Math.round(startsMin.reduce((a, b) => a + b, 0) / startsMin.length)));
          if (p.minutes > 0) {
            const chance = e.chance_of_playing_next_round;
            p.startProb = +Math.min(0.97, (sw / w) * (chance === null ? 1 : chance / 100)).toFixed(2);
          }
        }
        sources.push({ ...src, name: `Fantasy Premier League — ${ml.logs.length} registros jugador-partido`, fetchedAt: ml.fetchedAt });
      } catch (e) {
        warnings.push({ level: 'warn', source: 'Fantasy Premier League', message: `Registro por partido: ${(e as Error).message}. Titularidad estimada con la proporción de la temporada.` });
      }

      // Tiros, tiros a puerta y faltas: web oficial de la Premier League (mismo identificador Opta que FPL)
      try {
        const pl = await plPlayerSeason(plSeason(now), opts.force.has('lesiones') ? 60 : 360, opts.force.has('lesiones'));
        const best = new Map<string, (typeof pl.rows)[number]>();
        for (const x of pl.rows) if (!best.has(x.optaId) || best.get(x.optaId)!.minutes < x.minutes) best.set(x.optaId, x);
        let n = 0;
        for (const [el, p] of byFpl) {
          const x = best.get(String(r.data.elements.find((e) => e.id === el)?.code ?? ''));
          if (!x) continue;
          p.shots = x.shots; p.sot = x.sot; p.fouls = x.fouls;
          n++;
        }
        sources.push({ name: `premierleague.com — tiros y tiros a puerta de ${n} jugadores`, url: 'https://www.premierleague.com/stats', fetchedAt: pl.fetchedAt, verification: 'verificado' });
        if (pl.stale) warnings.push({ level: 'warn', source: 'premierleague.com', message: 'La web oficial no responde: se usan los tiros de la última copia guardada.' });
      } catch (e) {
        warnings.push({ level: 'warn', source: 'premierleague.com', message: `Tiros por jugador no disponibles: ${(e as Error).message}` });
      }
    } catch (e) {
      warnings.push({ level: 'warn', source: 'Fantasy Premier League', message: (e as Error).message });
    }
  }

  // ---------- 2c) LaLiga y Serie A: estadísticas de jugadores de sus webs oficiales + registro por diferencias de jornada ----------
  const LEAGUE_SITES = [
    { comp: 'PD' as const, prefix: 'LL', site: 'laliga.com', url: 'https://www.laliga.com/estadisticas-avanzadas', fetch: laligaSeason },
    { comp: 'SA' as const, prefix: 'SA', site: 'legaseriea.it', url: 'https://www.legaseriea.it/serie-a/statistiche/giocatori', fetch: serieASeason },
  ];
  for (const L of LEAGUE_SITES.filter((x) => opts.competitions.includes(x.comp))) {
    try {
      const force = opts.force.has('lesiones');
      const d = await L.fetch(plSeason(now), force ? 60 : 360, force);
      const leagueTeams = Object.values(teams).filter((t) => t.competitions.includes(L.comp));
      const memo = new Map<string, Team | undefined>();
      const teamOf = (n: string) => { if (!memo.has(n)) memo.set(n, bestTeam(n, leagueTeams, (t) => t.name) ?? bestTeam(n, leagueTeams, (t) => t.short)); return memo.get(n); };
      const fin = finished.filter((m) => m.comp === L.comp).map((m) => ({ id: `FD-${m.id}`, at: m.utcDate, homeId: tid(m.homeTeam.id), awayId: tid(m.awayTeam.id) }));
      const u = updateLeagueLogs(L.comp, plSeason(now), d, teamOf, fin, nowIso);
      const src: SourceRef = { name: `${L.site} (web oficial)`, url: L.url, fetchedAt: d.fetchedAt, verification: 'verificado' };
      const ps = leaguePlayers(L.prefix, u.st, u.rows, u.gp, teams, src);
      players.push(...ps);
      if (ps.length) playersOk = true;
      const nLogs = Object.values(u.st.logs).reduce((a, l) => a + l.length, 0);
      sources.push({ ...src, name: `${L.site} — ${ps.length} jugadores (tiros, a puerta, minutos, titularidades) · ${nLogs} registros jugador-partido` });
      const missing = leagueTeams.filter((t) => !u.rows.has(t.id));
      if (missing.length) warnings.push({ level: 'warn', source: L.site, message: `Sin emparejar con la web oficial: ${missing.map((t) => t.name).join(', ')} (sin mercados de jugador).` });
      if (u.gaps.length) warnings.push({ level: 'info', source: L.site, message: `${u.gaps.length} equipo(s) han jugado más de un partido desde la última actualización: esas jornadas no entran en el registro partido a partido.` });
      if (d.stale) warnings.push({ level: 'warn', source: L.site, message: 'La web oficial no responde: se usan los datos de jugadores de la última copia guardada.' });
    } catch (e) {
      warnings.push({ level: 'warn', source: L.site, message: `Estadísticas de jugadores no disponibles: ${(e as Error).message}` });
    }
  }

  // ---------- 3) API-Football: contraste de calendario, lesiones, alineaciones, jugadores ----------
  if (keys.apiFootball) {
    const leagueIds = new Set(opts.competitions.map((c) => AF_LEAGUES[c]));
    // Plan gratuito de API-Football: solo ayer, hoy y mañana. Lesiones y alineaciones de partidos posteriores
    // se cargan cuando entran en esa ventana (no se gastan peticiones que el plan rechazaría).
    const allowed = new Set([-1, 0, 1].map((o) => ymd(new Date(now.getTime() + o * 86400e3))));
    const allDays = [...new Set(fixtures.filter((f) => f.status !== 'finalizado').map((f) => f.kickoff.slice(0, 10)))];
    const days = allDays.filter((d) => allowed.has(d));
    if (allDays.length > days.length)
      warnings.push({ level: 'info', source: 'API-Football', message: `Plan gratuito: lesiones y alineaciones solo de ayer/hoy/mañana. Los partidos de otros ${allDays.length - days.length} días las tendrán cuando falte ≤ 1 día.` });
    const afFx: AfFixture[] = [];
    for (const d of days) {
      try {
        const r = await afFixturesByDate(d, keys.apiFootball, opts.force.has('partidos'));
        afFx.push(...r.data.response.filter((f) => leagueIds.has(f.league.id)));
      } catch (e) {
        warnings.push({ level: 'warn', source: 'API-Football', message: `Calendario ${d}: ${(e as Error).message}` });
      }
    }
    const afMap = new Map<string, AfFixture>();
    const fxSide = (f: Fixture) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff });
    const afPairs = matchFixtures(afFx, fixtures.filter((f) => f.status !== 'finalizado'), (e) => ({ home: e.teams.home.name, away: e.teams.away.name, at: e.fixture.date }), fxSide);
    for (const [match, fx] of afPairs) {
      const h = teams[fx.homeId].name, a = teams[fx.awayId].name;
      afMap.set(fx.id, match);
      const diff = Math.abs(new Date(match.fixture.date).getTime() - new Date(fx.kickoff).getTime()) / 60e3;
      fx.sources.push({ name: 'API-Football', fetchedAt: nowIso, verification: diff <= 15 ? 'contrastado' : 'no_verificado', note: diff > 15 ? `Hora distinta entre fuentes (${Math.round(diff)} min)` : 'Fecha y hora coinciden entre fuentes' });
      if (diff <= 15) fx.sources[0].verification = 'contrastado';
      else warnings.push({ level: 'warn', source: 'Contraste', message: `${h} vs ${a}: la hora difiere ${Math.round(diff)} min entre football-data.org y API-Football.` });
      if (!fx.referee && match.fixture.referee) fx.referee = { name: match.fixture.referee, source: { name: 'API-Football', fetchedAt: nowIso, verification: 'no_verificado' } };
      // Ligas secundarias: el CSV tarda días en traer el resultado; API-Football lo da al terminar
      // (también Europa League: su calendario no viene de football-data.org)
      if ((isSecondary(fx.competition) || fx.competition === 'EL') && ['FT', 'AET', 'PEN'].includes(match.fixture.status.short) && match.goals?.home != null && match.goals?.away != null) {
        fx.status = 'finalizado';
        // Resultado a los 90 minutos (lo que liquida las apuestas), no el de la prórroga
        const ft = match.score?.fulltime;
        fx.score = ft?.home != null && ft?.away != null ? { home: ft.home, away: ft.away } : { home: match.goals.home, away: match.goals.away };
        if (cupStore[fx.id]) cupStore[fx.id].score = fx.score;
      }
    }
    // Cuotas de bet365/bwin de API-Football (todos sus mercados) para los partidos de las próximas 12 h. Cada partido
    // gasta 1 de las 100 peticiones diarias: solo si quedan muchas (las alineaciones y lesiones tienen prioridad).
    const AF_ODDS_MIN_LEFT = 60, AF_ODDS_PER_RUN = 6;
    let afOddsReq = 0, afOddsFx = 0;
    const soonFx = fixtures
      .filter((f) => f.status === 'programado' && !isSecondary(f.competition) && afMap.has(f.id) && new Date(f.kickoff).getTime() > now.getTime() && new Date(f.kickoff).getTime() - now.getTime() < 12 * 3600e3)
      .sort((a, b) => a.kickoff.localeCompare(b.kickoff));
    for (const fx of soonFx) {
      const afId = afMap.get(fx.id)!.fixture.id;
      if (!afOddsFresh(afId, 360)) {
        if (afOddsReq >= AF_ODDS_PER_RUN || afQuota.remaining === undefined || afQuota.remaining < Math.max(AF_ODDS_MIN_LEFT, AF_RESERVE)) continue;
        afOddsReq++;
      }
      try {
        const r = await afOdds(afId, keys.apiFootball, false);
        const resp = r.data.response[0];
        if (!resp) continue;
        for (const q of afOddsToSelections(resp, () => undefined)) pushBook(fx, q.selectionId, q.price, q.bookmaker, q.at || r.fetchedAt);
        afOddsFx++;
      } catch (e) {
        warnings.push({ level: 'info', source: 'API-Football', message: `Cuotas bet365/bwin: ${(e as Error).message}` });
        break;
      }
    }
    if (afOddsFx) sources.push({ name: `API-Football — cuotas bet365/bwin de ${afOddsFx} partido(s) de las próximas 12 h`, url: 'https://www.api-football.com', fetchedAt: nowIso, verification: 'verificado' });

    // Estadísticas de jugadores (máximos goleadores por competición)
    for (const c of opts.competitions.filter((x) => !isSecondary(x) && AF_LEAGUES[x])) {
      try {
        const r = await afTopScorers(AF_LEAGUES[c], keys.apiFootballSeason, keys.apiFootball, false);
        for (const ps of r.data.response) {
          const st = ps.statistics[0];
          if (!st) continue;
          const team = bestTeam(st.team.name, Object.values(teams).filter((t) => t.competitions.includes(c)), (t) => t.name);
          if (!team || players.some((p) => p.id === `AF-P-${ps.player.id}` || (p.teamId === team.id && matchesPlayer(ps.player.name, p)))) continue;
          const posMap: Record<string, Position> = { Attacker: 'FW', Midfielder: 'MF', Defender: 'DF', Goalkeeper: 'GK' };
          const apps = st.games.appearences ?? 0;
          players.push({
            id: `AF-P-${ps.player.id}`, name: ps.player.name, teamId: team.id, position: posMap[st.games.position ?? ''] ?? 'FW', role: st.games.position ?? undefined,
            apps, starts: st.games.lineups ?? undefined, minutes: st.games.minutes ?? 0, goals: st.goals.total ?? 0, shots: st.shots.total ?? undefined, sot: st.shots.on ?? undefined,
            assists: st.goals.assists ?? 0, keyPasses: st.passes.key ?? undefined, tackles: st.tackles.total ?? undefined, interceptions: st.tackles.interceptions ?? undefined,
            duelsWonPct: st.duels.total ? Math.round(((st.duels.won ?? 0) / st.duels.total) * 100) : undefined, fouls: st.fouls.committed ?? undefined,
            yellow: st.cards.yellow ?? 0, red: st.cards.red ?? 0, penaltyTaker: (st.penalty.scored ?? 0) + (st.penalty.missed ?? 0) > 0,
            source: { name: `API-Football — goleadores ${c}`, fetchedAt: r.fetchedAt, verification: 'verificado' },
          });
        }
        playersOk = true;
        sources.push({ name: `API-Football — goleadores ${c} (${keys.apiFootballSeason})`, url: 'https://www.api-football.com', fetchedAt: r.fetchedAt, verification: 'verificado' });
      } catch (e) {
        const msg = (e as Error).message;
        if (/season/i.test(msg)) {
          warnings.push({ level: 'warn', source: 'API-Football', message: `Tu plan gratuito no incluye estadísticas de jugadores de la temporada ${keys.apiFootballSeason} (solo temporadas antiguas). Pestaña de jugadores pendiente; el impacto de las bajas no se puede cuantificar.` });
          break;
        }
        warnings.push({ level: 'warn', source: 'API-Football', message: `Goleadores ${c}: ${msg}` });
      }
    }
    // Lesiones y sanciones por fecha
    for (const d of days) {
      try {
        const r = await afInjuriesByDate(d, keys.apiFootball, opts.force.has('lesiones'));
        injuriesOk = true;
        const afToFx = new Map([...afMap.entries()].map(([fid, af]) => [af.fixture.id, fid]));
        const compOfLeague = (id: number) => (Object.entries(AF_LEAGUES).find(([, v]) => v === id)?.[0] ?? '') as CompetitionId;
        for (const inj of r.data.response.filter((x) => leagueIds.has(x.league.id))) {
          // Si el partido está emparejado, el equipo es su local o su visitante (el más parecido); si no, el más parecido de la competición
          const fid = afToFx.get(inj.fixture.id);
          const fxm = fid ? fixtures.find((f) => f.id === fid) : undefined;
          const team = fxm
            ? [teams[fxm.homeId], teams[fxm.awayId]].sort((p, q) => teamSimilarity(inj.team.name, q.name) - teamSimilarity(inj.team.name, p.name))[0]
            : bestTeam(inj.team.name, Object.values(teams).filter((t) => t.competitions.includes(compOfLeague(inj.league.id))), (t) => t.name);
          if (!team || teamSimilarity(inj.team.name, team.name) < 0.7) continue;
          const dup = availability.find((a) => a.teamId === team.id && (a.playerName === inj.player.name || matchesPlayer(inj.player.name, { name: a.playerName })));
          if (dup) {
            // Misma baja en dos fuentes independientes: contrastada
            if (dup.source.verification !== 'contrastado') dup.source = { ...dup.source, verification: 'contrastado', note: 'Coincide con API-Football' };
            continue;
          }
          const pl = players.find((p) => p.teamId === team.id && (p.id === `AF-P-${inj.player.id}` || matchesPlayer(inj.player.name, p)));
          const susp = /suspen|card|red/i.test(inj.player.reason);
          availability.push({
            id: `AF-I-${inj.fixture.id}-${inj.player.id}`, playerId: pl?.id, playerName: inj.player.name, teamId: team.id,
            type: susp ? 'sancion' : inj.player.type === 'Questionable' ? 'duda' : 'lesion',
            status: inj.player.type === 'Questionable' ? 'duda' : 'no_disponible', detail: inj.player.reason,
            impactAttack: 0, impactDefence: 0, impactText: '', marketsAffected: [],
            source: { name: 'API-Football — lesiones', fetchedAt: r.fetchedAt, verification: 'no_verificado', note: 'Agregador: confirmar con comunicado oficial del club' },
          });
        }
      } catch (e) {
        warnings.push({ level: 'warn', source: 'API-Football', message: `Lesiones ${d}: ${(e as Error).message}` });
      }
    }

    // Alineaciones: se publican ~1 h antes. Se consultan solo para partidos que empiezan en < 75 min
    // (o < 3 h si se pide la revisión manual de ese partido) y hasta 2 h después del inicio.
    for (const fx of fixtures) {
      const af = afMap.get(fx.id);
      const mins = (new Date(fx.kickoff).getTime() - now.getTime()) / 60e3;
      const windowMin = fx.id === opts.lineupFixtureId ? 180 : 75;
      // Ligas secundarias: sin estadísticas de jugadores, la alineación no se usa (se ahorran peticiones)
      if (!af || mins > windowMin || mins < -120 || isSecondary(fx.competition)) continue;
      try {
        const r = await afLineups(af.fixture.id, keys.apiFootball, opts.force.has('alineaciones'));
        lineupsOk = true;
        // API-Football publica los XI entre 20 y 40 min antes del inicio: se deja constancia de cada consulta
        fx.lineupCheck = { at: r.fetchedAt, found: r.data.response.length > 0 };
        for (const lu of r.data.response) {
          const side = teamSimilarity(lu.team.name, teams[fx.homeId].name) >= teamSimilarity(lu.team.name, teams[fx.awayId].name) ? 'home' : 'away';
          fx.lineups![side] = { teamId: side === 'home' ? fx.homeId : fx.awayId, status: 'confirmada', formation: lu.formation, starters: lu.startXI.map((s) => s.player.name), players: lu.startXI.map((s) => ({ name: s.player.name, number: s.player.number ?? undefined, pos: s.player.pos, grid: s.player.grid ?? undefined })), source: { name: 'API-Football — alineaciones', fetchedAt: r.fetchedAt, verification: 'verificado' } };
        }
        if (r.data.response.length) {
          const log = (fxLog[fx.id] ??= {});
          log.alineaciones ??= nowIso;
          fx.updates = log;
        }
      } catch (e) {
        warnings.push({ level: 'warn', source: 'API-Football', message: `Alineaciones ${fx.id}: ${(e as Error).message}` });
      }
    }
  } else if (!keys.bsd) {
    warnings.push({ level: 'warn', source: 'BSD', message: 'Sin BSD_API_KEY ni API_FOOTBALL_KEY: no hay alineaciones, ni lesiones fuera de la Premier. Las recomendaciones se degradan.' });
  }

  // ---------- 3-bis) BSD: resultados, hora contrastada, bajas y alineaciones ----------
  if (keys.bsd) {
    const src = (name: string, fetchedAt: string, note?: string): SourceRef => ({ name: `BSD — ${name}`, url: BSD_URL, fetchedAt, verification: 'no_verificado', ...(note ? { note } : {}) });
    const evOf = new Map<string, BsdEvent>();
    for (const [c, evs] of Object.entries(bsdEv) as [CompetitionId, BsdEvent[]][]) {
      const pairs = matchFixtures(evs.filter((e) => !e.replaced_by), fixtures.filter((f) => f.competition === c), (e) => ({ home: e.home_team, away: e.away_team, at: e.event_date }), (f) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff }));
      for (const [e, fx] of pairs) {
        evOf.set(fx.id, e);
        const diff = Math.abs(new Date(e.event_date).getTime() - new Date(fx.kickoff).getTime()) / 60e3;
        if (diff <= 15 && fx.sources[0]?.verification !== 'contrastado') { fx.sources[0].verification = 'contrastado'; fx.sources.push({ ...src('calendario', nowIso, 'Fecha y hora coinciden entre fuentes'), verification: 'contrastado' }); }
        else if (diff > 15 && fx.status === 'programado') warnings.push({ level: 'warn', source: 'Contraste', message: `${teams[fx.homeId].name} vs ${teams[fx.awayId].name}: la hora difiere ${Math.round(diff)} min entre fuentes.` });
        // Resultado a los 90 minutos si nuestra fuente aún no lo tiene
        if (e.status === 'finished' && e.home_score !== null && e.away_score !== null) {
          if (fx.status !== 'finalizado' || !fx.score) { fx.status = 'finalizado'; fx.score = { home: e.home_score, away: e.away_score }; if (cupStore[fx.id]) cupStore[fx.id].score = fx.score; }
          else if (!['CL', 'EL'].includes(c) && (fx.score.home !== e.home_score || fx.score.away !== e.away_score)) warnings.push({ level: 'warn', source: 'Contraste', message: `${teams[fx.homeId].name} vs ${teams[fx.awayId].name}: ${fx.score.home}-${fx.score.away} en nuestra fuente y ${e.home_score}-${e.away_score} en BSD.` });
          if (c === 'EL') {
            const row = bsdElStats.get(e.id);
            if (!fx.corners && row?.hc !== undefined && row.ac !== undefined) fx.corners = { home: row.hc, away: row.ac };
            if (!fx.shots && row?.hs !== undefined && row.as !== undefined) fx.shots = { home: row.hs, away: row.as };
          }
          if (!fx.ht && typeof e.home_score_ht === 'number' && typeof e.away_score_ht === 'number') fx.ht = { home: e.home_score_ht, away: e.away_score_ht };
        }
      }
    }
    // Jugadores de Bundesliga y Ligue 1 (sin otra fuente): sirven para medir cuánto pesa cada baja
    for (const c of ['BL1', 'FL1'] as const) {
      const ids = new Map<string, { bsdId: number; seasonId: number }>();
      for (const f of fixtures) {
        const e = f.competition === c ? evOf.get(f.id) : undefined;
        if (e?.season_id) { ids.set(f.homeId, { bsdId: e.home_team_id, seasonId: e.season_id }); ids.set(f.awayId, { bsdId: e.away_team_id, seasonId: e.season_id }); }
      }
      let n = 0;
      try {
        for (const [id, x] of ids) {
          if (players.some((p) => p.teamId === id)) continue;
          const ps = await bsdTeamPlayers(c, { ...x, id, games: teams[id].played ?? teams[id].season?.played ?? 0 }, keys.bsd);
          players.push(...ps); n += ps.length;
        }
      } catch (e) { warnings.push({ level: 'warn', source: 'BSD', message: `Jugadores de ${c}: ${(e as Error).message}` }); }
      if (n) { playersOk = true; sources.push(src(`${c}: ${n} jugadores (goles, xG, tiros y minutos; titularidades estimadas)`, nowIso)); }
    }
    // Bajas y alineaciones de los próximos 4 días (las ligas secundarias no tienen datos de jugadores: no se piden).
    // Cerca del partido se pregunta en cada ejecución: la oficial suele salir entre 75 y 45 min antes.
    const next = fixtures.filter((f) => evOf.has(f.id) && !isSecondary(f.competition) && f.status !== 'finalizado' && f.status !== 'aplazado')
      .map((f) => ({ f, mins: (new Date(f.kickoff).getTime() - now.getTime()) / 60e3 })).filter((x) => x.mins < 4 * 1440 && x.mins > -130).sort((a, b) => a.mins - b.mins);
    const seen = new Set<string>();
    let nOut = 0, nConf = 0, nProb = 0, last = nowIso;
    for (const { f: fx, mins } of next) {
      let l: Awaited<ReturnType<typeof bsdLineups>>;
      try { l = await bsdLineups(evOf.get(fx.id)!.id, keys.bsd, mins < 100 ? 4 : mins < 1440 ? 110 : 350); } catch (e) {
        warnings.push({ level: 'warn', source: 'BSD', message: `Bajas y alineaciones: ${(e as Error).message}` });
        break;
      }
      last = l.fetchedAt;
      const confirmed = l.data.lineup_status === 'confirmed';
      if (mins <= 75) fx.lineupCheck = { at: l.fetchedAt, found: confirmed || !!fx.lineupCheck?.found };
      for (const side of ['home', 'away'] as const) {
        const teamId = side === 'home' ? fx.homeId : fx.awayId;
        const s = l.data.lineups?.[side];
        if (s?.players?.length === 11 && fx.lineups && fx.lineups[side].status !== 'confirmada') {
          fx.lineups[side] = {
            teamId, status: confirmed ? 'confirmada' : 'probable', formation: s.formation || undefined, starters: s.players.map((p) => p.name),
            players: s.players.map((p) => ({ name: p.name, number: p.jersey_number, pos: p.position })),
            source: src(confirmed ? 'alineación confirmada' : 'alineación probable', l.fetchedAt, confirmed ? undefined : 'Predicción de BSD: no es oficial y no cambia los cálculos'),
          };
          if (confirmed) { nConf++; lineupsOk = true; } else nProb++;
        }
        // La lista de bajas es por partido (una sanción de liga no vale en Europa): manda el partido más cercano de cada equipo
        if (seen.has(teamId) || !l.data.unavailable_players) continue;
        seen.add(teamId);
        for (const o of bsdOuts(l.data, side)) {
          const dup = availability.find((a) => a.teamId === teamId && (a.playerName === o.name || matchesPlayer(o.name, { name: a.playerName }) || matchesPlayer(a.playerName, { name: o.name })));
          const pl = players.find((p) => p.teamId === teamId && matchesPlayer(o.name, p));
          if (dup || (pl && availability.some((a) => a.playerId === pl.id))) {
            const d = dup ?? availability.find((a) => a.playerId === pl!.id)!;
            if (d.source.verification !== 'contrastado') d.source = { ...d.source, verification: 'contrastado', note: 'Coincide con BSD' };
            continue;
          }
          // En la Premier manda la lista oficial del Fantasy: lo que no esté en ella no se añade
          if (teams[teamId].leagueId === 'PL') continue;
          availability.push({
            id: `BSD-I-${fx.id}-${o.id}`, playerId: pl?.id, playerName: o.name, teamId, ...bsdAbsence(o), impactAttack: 0, impactDefence: 0, impactText: '', marketsAffected: [],
            source: src('bajas', l.fetchedAt, 'Agregador: confirmar con el club'),
          });
          nOut++;
          injuriesOk = true;
        }
      }
      if (confirmed) { const log = (fxLog[fx.id] ??= {}); log.alineaciones ??= nowIso; fx.updates = log; }
    }
    if (next.length) sources.push({ ...src(`${nOut} bajas, ${nConf / 2} alineaciones confirmadas y ${nProb / 2} probables`, last) });
    // Árbitro designado (nombre) de los partidos de los próximos 3 días que no lo tengan
    for (const { f: fx, mins } of next) {
      const rid = evOf.get(fx.id)!.referee_id;
      if (fx.referee || !rid || mins > 3 * 1440) continue;
      try {
        const r = await bsdReferee(rid, keys.bsd);
        if (r.name) fx.referee = { name: r.name, source: src('árbitro', r.fetchedAt) };
      } catch (e) { warnings.push({ level: 'info', source: 'BSD', message: `Árbitros: ${(e as Error).message}` }); break; }
    }
  }

  // ---------- 3a) Alineaciones introducidas a mano (cuando salen antes en la web del club que en la API) ----------
  const manual = readJsonFile<ManualLineups>('manualLineups.json', {});
  for (const fx of fixtures) {
    const ml = manual[fx.id];
    if (!ml || !fx.lineups) continue;
    for (const side of ['home', 'away'] as const) {
      const m = ml[side];
      if (!m || fx.lineups[side].status === 'confirmada') continue; // la de la API manda si ya ha llegado
      fx.lineups[side] = { teamId: side === 'home' ? fx.homeId : fx.awayId, status: 'confirmada', formation: m.formation, starters: m.starters,
        source: { name: 'Introducida a mano por ti', fetchedAt: m.at, verification: 'no_verificado', note: 'Pendiente de confirmar con API-Football' } };
      const log = (fxLog[fx.id] ??= {});
      log.alineaciones ??= m.at;
      fx.updates = log;
    }
  }

  // ---------- 3b) Impacto de cada baja (xG + xA del jugador sobre el total del equipo; titular habitual en defensa) ----------
  for (const a of availability) {
    if (a.impactText) continue;
    const squad = players.filter((p) => p.teamId === a.teamId);
    const pl = squad.find((p) => p.id === a.playerId) ?? squad.find((p) => matchesPlayer(a.playerName, p));
    if (!pl) {
      Object.assign(a, { impactText: 'Impacto no cuantificado: no hay estadísticas individuales de este jugador en las fuentes conectadas.', marketsAffected: ['Impacto por determinar'] });
      continue;
    }
    a.playerId = pl.id;
    const teamProd = squad.reduce((s, p) => s + (p.xg ?? p.goals) + (p.xa ?? p.assists) * 0.6, 0) || 1;
    const share = ((pl.xg ?? pl.goals) + (pl.xa ?? pl.assists) * 0.6) / teamProd;
    const team = teams[a.teamId];
    const regular = (pl.starts ?? 0) / Math.max(1, team.played ?? 1);
    a.impactAttack = +Math.min(0.15, share * 0.5).toFixed(3);
    a.impactDefence = pl.position === 'GK' ? +(0.06 * regular).toFixed(3) : pl.position === 'DF' ? +(0.04 * regular).toFixed(3) : 0;
    a.impactText = a.impactAttack >= 0.02
      ? `Aporta ~${Math.round(share * 100)} % de la producción ofensiva (xG + xA) del equipo: −${Math.round(a.impactAttack * 100)} % de goles esperados.${a.impactDefence ? ` Titular habitual en defensa: +${Math.round(a.impactDefence * 100)} % de goles en contra.` : ''}`
      : a.impactDefence ? `Titular habitual en defensa (${Math.round(regular * 100)} % de titularidades): +${Math.round(a.impactDefence * 100)} % de goles en contra.` : 'Jugador de rotación: impacto pequeño en el equipo.';
    a.marketsAffected = a.impactAttack >= 0.02 ? ['Goles del equipo', 'Goleador', 'Asistencias'] : a.impactDefence ? ['Goles en contra', 'Ambos marcan'] : ['Impacto menor'];
  }

  // ---------- 3c) Árbitros: designación (football-data.co.uk / football-data.org / API-Football) e historial de tarjetas ----------
  let refereesOk = false;
  const refRows = Object.values(coUkRows).flat() as CoUkRow[];
  const refTable: RefereeStats[] = refereeTable(refRows);
  let coUkUp: Awaited<ReturnType<typeof coUkFixtures>> | undefined;
  try {
    const up = await coUkFixtures(opts.force.has('partidos'));
    coUkUp = up;
    const pend = fixtures.filter((f) => f.status === 'programado');
    const pairs = matchFixtures(up.rows.filter((r) => r.referee), pend, (row) => ({ home: row.home, away: row.away, at: `${row.date}T15:00:00Z` }), (f) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff }));
    for (const [row, fx] of pairs) if (!fx.referee) fx.referee = { name: row.referee!, source: { name: 'football-data.co.uk — designaciones', fetchedAt: up.fetchedAt, verification: 'verificado' } };
  } catch (e) {
    warnings.push({ level: 'info', source: 'football-data.co.uk', message: `Designaciones arbitrales: ${(e as Error).message}` });
  }
  for (const fx of fixtures) {
    if (!fx.referee) continue;
    const st = refTable.find((r) => sameReferee(r.name, fx.referee!.name));
    if (st && st.games >= 3) {
      fx.referee.yellowPerGame = +st.yellowPerGame.toFixed(2);
      fx.referee.name = `${fx.referee.name} (${st.games} partidos, ${st.yellowPerGame.toFixed(1)} amarillas/partido)`;
      refereesOk = true;
    }
  }
  if (refTable.length) sources.push({ name: `football-data.co.uk — historial de ${refTable.length} árbitros (ligas inglesas)`, url: 'https://www.football-data.co.uk', fetchedAt: new Date().toISOString(), verification: 'verificado' });

  // ---------- 4) The Odds API: cuotas ----------
  let oddsOk = false;
  if (keys.odds) {
    const oLog = readJsonFile<OddsLog>('oddsLog.json', {});
    // Solo competiciones con partidos próximos; descarga real solo si la ejecución lo permite (créditos limitados)
    const withFixtures = new Set(fixtures.filter((f) => f.status === 'programado').map((f) => f.competition));
    for (const c of opts.competitions.filter((x) => withFixtures.has(x))) {
      try {
        const r = await oaOdds(c, keys.odds, keys.oddsRegions, opts.oddsRefresh.includes(c) ? 'refresh' : 'cache');
        if (!r) {
          warnings.push({ level: 'info', source: 'The Odds API', message: `${c}: cuotas aún no descargadas (se descargan al pulsar «Actualizar» o en la siguiente actualización automática con créditos).` });
          continue;
        }
        oddsOk = true;
        sources.push({ name: `The Odds API — ${c}`, url: 'https://the-odds-api.com', fetchedAt: r.fetchedAt, verification: 'verificado' });
        // Ligas secundarias: los partidos salen de estos mismos eventos (id OA-…); el resto de eventos no interesa
        const oaPairs = isSecondary(c) || c === 'EL'
          ? new Map(r.data.flatMap((e) => { const f = fixtures.find((x) => x.id === `OA-${e.id}` && x.status !== 'finalizado'); return f ? [[e, f] as const] : []; }))
          : matchFixtures(r.data, fixtures.filter((f) => f.competition === c && f.status !== 'finalizado'), (e) => ({ home: e.home_team, away: e.away_team, at: e.commence_time }), (f) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff }));
        const upcomingEv = r.data.filter((e) => new Date(e.commence_time).getTime() < now.getTime() + opts.days * 86400e3);
        const unmatched = upcomingEv.filter((e) => !oaPairs.has(e));
        if (unmatched.length && !isSecondary(c))
          warnings.push({ level: 'info', source: 'The Odds API', message: `${c}: ${unmatched.length} evento(s) de cuotas sin emparejar con seguridad (no se usan): ${unmatched.slice(0, 3).map((e) => `${e.home_team} vs ${e.away_team}`).join('; ')}` });
        for (const [ev, fx] of oaPairs) {
          const sels = toSelections(ev);
          // Winamax (la casa del usuario): su cuota es la que se usa para el valor esperado y las combinadas.
          // Aquí solo están la web francesa y la alemana; si OddsPapi trae la española (4b), sustituye a esta.
          const wmx = new Map<string, (typeof sels)[number]>();
          for (const s of sels) if (/winamax/i.test(s.bookmaker) && (!wmx.has(s.selectionId) || /\(FR\)/.test(s.bookmaker))) wmx.set(s.selectionId, s);
          for (const s of wmx.values()) {
            const k = `${fx.id}|${s.selectionId}|${PLAY_BOOK}`;
            const prev = oLog[k];
            if (!prev?.es && new Date(fx.kickoff).getTime() > now.getTime()) oLog[k] = { first: prev?.first ?? s.price, firstAt: prev?.firstAt ?? r.fetchedAt, last: s.price, lastAt: r.fetchedAt };
            odds.push({ fixtureId: fx.id, selectionId: s.selectionId, price: s.price, bookmaker: PLAY_BOOK, fetchedAt: s.at || r.fetchedAt, openingPrice: oLog[k]?.first, openingAt: oLog[k]?.firstAt, verification: 'verificado', reference: false });
          }
          for (const s of sels) {
            // Referencia: la casa de menor margen (de ella sale la probabilidad justa)
            if (!s.reference) continue;
            // Referencia (menor margen): guarda apertura/cierre y de ella sale la probabilidad justa
            const k = `${fx.id}|${s.selectionId}`;
            const prev = oLog[k];
            if (new Date(fx.kickoff).getTime() > now.getTime()) oLog[k] = { first: prev?.first ?? s.price, firstAt: prev?.firstAt ?? r.fetchedAt, last: s.price, lastAt: r.fetchedAt };
            odds.push({ fixtureId: fx.id, selectionId: s.selectionId, price: s.price, bookmaker: s.bookmaker, fetchedAt: r.fetchedAt, openingPrice: oLog[k]?.first, openingAt: oLog[k]?.firstAt, verification: 'verificado', reference: true });
          }
        }
      } catch (e) {
        warnings.push({ level: 'warn', source: 'The Odds API', message: `${c}: ${(e as Error).message}` });
      }
    }
    writeJsonFile('oddsLog.json', oLog);
  } else {
    warnings.push({ level: 'warn', source: 'The Odds API', message: 'Sin ODDS_API_KEY: no hay cuotas, por lo que no se calcula valor esperado.' });
  }
  // ---------- 4b) OddsPapi: Winamax de ambos marcan, goles, goles por equipo, doble oportunidad y córneres ----------
  // Las cuotas de la web española sustituyen a las de The Odds API (francesa); si vienen de la francesa, solo rellenan.
  if (keys.oddsPapi) {
    try {
      const op = await opFetchAll(keys.oddsPapi, now, (m) => warnings.push({ level: 'info', source: 'OddsPapi', message: m }));
      try { await opMarketReport(keys.oddsPapi, op.fixtures); } catch { /* solo informativo */ }
      if (op.markets && op.fixtures.length) {
        const have = new Set(odds.filter((q) => q.bookmaker === PLAY_BOOK).map((q) => `${q.fixtureId}|${q.selectionId}`));
        const oLog = readJsonFile<OddsLog>('oddsLog.json', {});
        const at = op.fetchedAt ?? nowIso;
        const byComp = new Map<CompetitionId, OpFixture[]>();
        for (const e of op.fixtures) {
          const c = OP_GROUPS.map((g) => g.tournaments[e.tournamentId]).find(Boolean);
          if (c) byComp.set(c, [...(byComp.get(c) ?? []), e]);
        }
        let nFx = 0, nQ = 0, nPg = 0, nEs = 0, unmatched = 0;
        for (const [c, evs] of byComp) {
          const soon = evs.filter((e) => new Date(e.startTime).getTime() < now.getTime() + opts.days * 86400e3 && new Date(e.startTime).getTime() > now.getTime());
          const pairs = matchFixtures(soon, fixtures.filter((f) => f.competition === c && f.status === 'programado'), (e) => ({ home: e.participant1Name, away: e.participant2Name, at: e.startTime }), (f) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff }));
          unmatched += soon.length - pairs.size;
          for (const [ev, fx] of pairs) {
            let added = 0;
            const es = opBook(ev) === 'winamax.es';
            const quotes = opToSelections(ev, op.markets);
            if (es) {
              const ids = new Set(quotes.map((q) => q.selectionId));
              for (let i = odds.length - 1; i >= 0; i--) if (odds[i].fixtureId === fx.id && odds[i].bookmaker === PLAY_BOOK && ids.has(odds[i].selectionId)) odds.splice(i, 1);
              nEs++;
            }
            for (const s of quotes) {
              if (!es && have.has(`${fx.id}|${s.selectionId}`)) continue;
              const k = `${fx.id}|${s.selectionId}|${PLAY_BOOK}`;
              // La apertura no mezcla webs: al pasar a la española se empieza de nuevo
              const prev = es && !oLog[k]?.es ? undefined : oLog[k];
              oLog[k] = { first: prev?.first ?? s.price, firstAt: prev?.firstAt ?? at, last: s.price, lastAt: at, ...(es ? { es } : {}) };
              odds.push({ fixtureId: fx.id, selectionId: s.selectionId, price: s.price, bookmaker: PLAY_BOOK, fetchedAt: at, openingPrice: oLog[k].first, openingAt: oLog[k].firstAt, verification: 'verificado', reference: false });
              added++;
            }
            // Goleador: solo ligas con registro de jugadores por partido (se puede liquidar) y nombre inequívoco
            if (['PL', 'PD', 'SA'].includes(c)) {
              const squad = players.filter((p) => p.teamId === fx.homeId || p.teamId === fx.awayId);
              const done = new Set<string>();
              for (const s of opScorers(ev, op.markets)) {
                const ps = squad.filter((p) => matchesPlayer(s.name, p));
                if (ps.length !== 1 || done.has(ps[0].id)) continue;
                done.add(ps[0].id);
                const sid = `PG:${ps[0].id}`;
                odds.push({ fixtureId: fx.id, selectionId: sid, price: s.price, bookmaker: PLAY_BOOK, fetchedAt: at, verification: 'verificado', reference: !odds.some((q) => q.fixtureId === fx.id && q.selectionId === sid && q.reference !== false) });
                nPg++;
              }
            }
            if (added) { nFx++; nQ += added; }
          }
        }
        writeJsonFile('oddsLog.json', oLog);
        if (nFx) sources.push({ name: `OddsPapi — Winamax ${nEs === nFx ? 'España' : nEs ? 'España y Francia' : 'Francia'}: ${nQ} cuotas (resultado, hándicap, goles, partes, tiros) y ${nPg} de goleadores en ${nFx} partidos`, url: 'https://oddspapi.io', fetchedAt: at, verification: 'verificado' });
        if (unmatched) warnings.push({ level: 'info', source: 'OddsPapi', message: `${unmatched} partido(s) de OddsPapi sin emparejar con seguridad con nuestro calendario (no se usan).` });
      }
    } catch (e) {
      warnings.push({ level: 'warn', source: 'OddsPapi', message: String((e as Error).message).replaceAll(keys.oddsPapi, 'REDACTED') });
    }
  }
  // ---------- 4c) bet365 y bwin de football-data.co.uk (gratis; el archivo se publica ~2 veces por semana) ----------
  if (coUkUp) {
    const pend = fixtures.filter((f) => f.status === 'programado');
    let n = 0;
    for (const [div, comp] of Object.entries(CO_UK_COMP)) {
      const rows = coUkUp.rows.filter((r) => r.div === div && r.odds);
      const cands = pend.filter((f) => f.competition === comp);
      if (!rows.length || !cands.length) continue;
      // Ligas secundarias: sus equipos se crearon con los nombres de este mismo CSV
      const pairs = isSecondary(comp)
        ? new Map(rows.flatMap((r) => { const f = cands.find((x) => x.homeId === secondaryTeamId(comp, r.home) && x.awayId === secondaryTeamId(comp, r.away)); return f ? [[r, f] as const] : []; }))
        : matchFixtures(rows, cands, (row) => ({ home: row.home, away: row.away, at: `${row.date}T15:00:00Z` }), (f) => ({ home: teams[f.homeId].name, away: teams[f.awayId].name, at: f.kickoff }));
      for (const [row, fx] of pairs) {
        const o = row.odds!, at = coUkUp.oddsAt;
        (['H', 'D', 'A'] as const).forEach((k, i) => { pushBook(fx, `1X2:${k}`, o.b365?.[i], 'Bet365', at); pushBook(fx, `1X2:${k}`, o.bw?.[i], 'Bwin', at); });
        if (o.b365o25 && o.b365u25) { pushBook(fx, 'OU:2.5:O', o.b365o25, 'Bet365', at); pushBook(fx, 'OU:2.5:U', o.b365u25, 'Bet365', at); }
        if (o.ahLine !== undefined && [-1.5, -0.5, 0.5, 1.5].includes(o.ahLine) && o.b365ahH && o.b365ahA) { pushBook(fx, `AH:${o.ahLine}:H`, o.b365ahH, 'Bet365', at); pushBook(fx, `AH:${o.ahLine}:A`, o.b365ahA, 'Bet365', at); }
        n++;
      }
    }
    if (n) sources.push({ name: `football-data.co.uk — cuotas bet365/bwin de ${n} partidos (archivo publicado ~2 veces por semana)`, url: 'https://www.football-data.co.uk/matches.php', fetchedAt: coUkUp.oddsAt, verification: 'verificado' });
  }
  // Una cuota por casa y selección: la más reciente (API-Football suele ser más nueva que el CSV)
  const bestExtra = new Map<string, OddsQuote>();
  for (const q of extra) {
    const k = `${q.fixtureId}|${q.selectionId}|${q.bookmaker}`;
    if (!bestExtra.has(k) || bestExtra.get(k)!.fetchedAt < q.fetchedAt) bestExtra.set(k, q);
  }
  odds.push(...bestExtra.values());

  writeJsonFile('fixtureLog.json', fxLog);
  writeJsonFile('cupFixtures.json', cupStore);

  // ---------- 4c) Elo propio (resultados de los CSV y de API-Football; sin consultas nuevas salvo ayer/hoy) ----------
  let elo: Awaited<ReturnType<typeof buildElo>>;
  try {
    elo = await buildElo(teams, keys.apiFootball, now, (m) => warnings.push({ level: 'info', source: 'Elo propio', message: m }));
    if (elo) sources.push({ name: `Elo propio (${elo.matches} partidos, ${elo.teams} equipos; ${(1 / elo.goalsPerElo).toFixed(0)} puntos ≈ 1 gol)`, fetchedAt: elo.updatedAt, verification: 'verificado' });
  } catch (e) {
    warnings.push({ level: 'warn', source: 'Elo propio', message: `No se pudo calcular: ${(e as Error).message}` });
  }

  // ---------- 4b) Cuotas de jugadores cargadas bajo demanda (se limpian los partidos ya jugados) ----------
  const pStore = readFootProps();
  for (const fid of Object.keys(pStore)) if (!fixtures.some((f) => f.id === fid && f.status === 'programado')) delete pStore[fid];
  writeFootProps(pStore);
  const pq = footPropQuotes(pStore, fixtures, teams, players);
  odds.push(...pq.quotes);
  if (pq.quotes.length) sources.push({ name: `The Odds API — cuotas de jugadores (${Object.keys(pStore).length} partido(s), bajo demanda)`, url: 'https://the-odds-api.com', fetchedAt: Object.values(pStore).map((x) => x.fetchedAt).sort()[0], verification: 'verificado' });
  if (pq.unmatched) warnings.push({ level: 'info', source: 'The Odds API', message: `Cuotas de jugadores: ${pq.unmatched} línea(s) sin emparejar con seguridad con un jugador (no se usan).` });
  const propsMeta = {
    costPerFixture: footPropCost(keys.oddsRegions), remaining: oddsQuota.remaining,
    loaded: Object.fromEntries(Object.entries(pStore).map(([k, v]) => [k, v.fetchedAt])),
    competitions: [...new Set(fixtures.filter((f) => f.status === 'programado' && fixtureHasPlayers(f, players)).map((f) => f.competition))],
  };

  warnings.push({ level: 'info', source: 'Cobertura', message: `xG por partido: ${[...xgComps].map(([c, n]) => `${c} ${n}`).join(', ') || 'ninguno'}${bsdElStats.size ? `, EL ${[...bsdElStats.values()].filter((r) => r.hxg !== undefined).length}` : ''}. En los partidos sin xG se usan los goles. Perfiles tácticos sin fuente conectada.` });
  return {
    mode: 'live', generatedAt: nowIso, teams, fixtures, players, availability, odds, propsMeta, sources, warnings, ...(elo ? { elo } : {}),
    coverage: {
      fixtures: true, standings: rankOf.size > 0, results: finished.length > 0, xg: xgOf.size > 0, advancedStats: statsOf.size > 0, injuries: injuriesOk, lineups: lineupsOk,
      playerStats: playersOk, tactics: false, odds: oddsOk, referees: refereesOk || refTable.length > 0,
    },
  };
}

export const ALL_COMPETITIONS = COMPETITION_IDS;

/** Estadísticas del partido desde el punto de vista de un equipo (local o visitante). */
function statsFor(row: CoUkRow | undefined, home: boolean): Partial<MatchRecord> {
  if (!row) return {};
  const [mine, theirs] = home ? ['h', 'a'] : ['a', 'h'];
  const g = (k: string) => (row as unknown as Record<string, number | undefined>)[k];
  return {
    shots: g(`${mine}s`), shotsAgainst: g(`${theirs}s`), sot: g(`${mine}st`), sotAgainst: g(`${theirs}st`),
    corners: g(`${mine}c`), cornersAgainst: g(`${theirs}c`), fouls: g(`${mine}f`), yellow: g(`${mine}y`), red: g(`${mine}r`),
  };
}

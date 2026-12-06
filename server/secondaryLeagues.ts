// Ligas secundarias (Noruega, Portugal, Países Bajos, Turquía): solo los partidos de unos pocos equipos elegidos
// (COMPETITIONS[c].secondary.focus) y solo para completar combinadas. Gratis y sin claves nuevas:
//  · football-data.co.uk: resultados de la temporada (y, salvo Noruega, tiros, córneres, tarjetas y xG) → equipos,
//    clasificación calculada y forma reciente para el modelo; también el resultado final para liquidar el histórico.
//  · The Odds API, lista de eventos (no gasta créditos): calendario. Las cuotas 1X2 se piden aparte (1 crédito por liga).
import { COMPETITIONS, type CompetitionId, type DataWarning, type Fixture, type MatchRecord, type SourceRef, type Team } from '../src/types';
import { coUkCsv, seasonCode, type CoUkRow } from './providers/footballDataCoUk';
import { oaEvents } from './providers/oddsApi';
import { bestTeam, normName, readJsonFile, teamSimilarity, writeJsonFile } from './util';

/** Archivo de football-data.co.uk de cada liga ("new/…" = formato de ligas extra: solo resultados). */
export const SECONDARY_CSV: Partial<Record<CompetitionId, () => string>> = {
  NOR: () => 'new/NOR.csv',
  PPL: () => `mmz4281/${seasonCode()}/P1.csv`,
  DED: () => `mmz4281/${seasonCode()}/N1.csv`,
  TSL: () => `mmz4281/${seasonCode()}/T1.csv`,
};

/** Nombres de The Odds API que no se parecen lo bastante a los del CSV. */
const ALIAS: Record<string, string> = {
  'sporting lisbon': 'Sp Lisbon', 'sporting cp': 'Sp Lisbon', braga: 'Sp Braga', 'sc braga': 'Sp Braga', 'fc porto': 'Porto',
  'vitoria sc': 'Guimaraes', 'vitoria guimaraes': 'Guimaraes', 'cf estrela': 'Estrela', 'academico de viseu': 'Academico Viseu',
  'psv eindhoven': 'PSV Eindhoven', 'fc twente enschede': 'Twente', 'nec nijmegen': 'Nijmegen', 'fc zwolle': 'Zwolle', 'sc telstar': 'Telstar',
  'go ahead eagles': 'Go Ahead Eagles', 'sc cambuur': 'Cambuur', 'ado den haag': 'Den Haag', 'fc utrecht': 'Utrecht',
  'bodo glimt': 'Bodo/Glimt', 'viking fk': 'Viking', 'sk brann': 'Brann', 'sarpsborg fk': 'Sarpsborg 08', 'fredrikstad fk': 'Fredrikstad',
  'ik start': 'Start', 'kristiansund bk': 'Kristiansund', 'kfum': 'KFUM Oslo', 'tromso': 'Tromso', 'hamkam': 'HamKam',
  'basaksehir': 'Buyuksehyr', 'torku konyaspor': 'Konyaspor', 'gazisehir gaziantep': 'Gaziantep', 'caykur rizespor': 'Rizespor',
  'amed sk': 'Amedspor', amed: 'Amedspor', 'besiktas jk': 'Besiktas', 'genclerbirligi sk': 'Genclerbirligi', 'kasimpasa sk': 'Kasimpasa', 'goztepe': 'Goztep', 'erzurum bb': 'Erzurumspor', 'corum fk': 'Corum',
};

/** Nombre para mostrar (el del CSV va abreviado y sin acentos). */
const DISPLAY: Record<string, string> = {
  'Sp Lisbon': 'Sporting CP', 'Sp Braga': 'SC Braga', Guimaraes: 'Vitória SC', 'Academico Viseu': 'Académico de Viseu', Famalicao: 'Famalicão', Maritimo: 'Marítimo',
  Buyuksehyr: 'İstanbul Başakşehir', Goztep: 'Göztepe', Fenerbahce: 'Fenerbahçe', Besiktas: 'Beşiktaş', Eyupspor: 'Eyüpspor', Genclerbirligi: 'Gençlerbirliği', Kasimpasa: 'Kasımpaşa', Corum: 'Çorum FK', Rizespor: 'Çaykur Rizespor',
  'For Sittard': 'Fortuna Sittard', 'Den Haag': 'ADO Den Haag', Nijmegen: 'NEC Nijmegen', 'PSV Eindhoven': 'PSV', Twente: 'FC Twente', Utrecht: 'FC Utrecht', Zwolle: 'PEC Zwolle',
  'Bodo/Glimt': 'Bodø/Glimt', Valerenga: 'Vålerenga', Lillestrom: 'Lillestrøm', Tromso: 'Tromsø', 'Sarpsborg 08': 'Sarpsborg 08', Aalesund: 'Aalesund',
};
const display = (n: string) => DISPLAY[n] ?? n;

interface StoredFx { comp: CompetitionId; kickoff: string; home: string; away: string }
type Store = Record<string, StoredFx>;

export const secondaryTeamId = (comp: CompetitionId, name: string) => `X-${comp}-${normName(name).replace(/\s+/g, '-')}`;
const rowAt = (r: CoUkRow) => `${r.date}T${r.time && /^\d\d:\d\d$/.test(r.time) ? r.time : '15:00'}:00Z`;

/** Equipo del CSV para un nombre de The Odds API (alias, después parecido de nombres sin ambigüedad). */
const ALIAS_N = new Map(Object.entries(ALIAS).map(([k, v]) => [normName(k), v]));
export function csvTeamFor(name: string, csvTeams: string[]): string | undefined {
  const a = ALIAS[normName(name)] ?? ALIAS_N.get(normName(name));
  if (a && csvTeams.includes(a)) return a;
  const exact = csvTeams.find((t) => normName(t) === normName(name));
  return exact ?? bestTeam(name, csvTeams, (t) => t, 0.75);
}

/** Clasificación (puntos, diferencia, goles) a partir de los partidos jugados. */
function table(rows: CoUkRow[]) {
  const t = new Map<string, { played: number; pts: number; gf: number; ga: number }>();
  for (const r of rows) {
    if (r.fthg === undefined || r.ftag === undefined) continue;
    for (const [me, gf, ga] of [[r.home, r.fthg, r.ftag], [r.away, r.ftag, r.fthg]] as const) {
      const x = t.get(me) ?? { played: 0, pts: 0, gf: 0, ga: 0 };
      x.played++; x.gf += gf; x.ga += ga; x.pts += gf > ga ? 3 : gf === ga ? 1 : 0;
      t.set(me, x);
    }
  }
  const sorted = [...t.entries()].sort((a, b) => b[1].pts - a[1].pts || (b[1].gf - b[1].ga) - (a[1].gf - a[1].ga) || b[1].gf - a[1].gf);
  return new Map(sorted.map(([name, x], i) => [name, { ...x, rank: i + 1, size: sorted.length }]));
}

export interface SecondaryCtx {
  comps: CompetitionId[];
  teams: Record<string, Team>;
  fixtures: Fixture[];
  warnings: DataWarning[];
  sources: SourceRef[];
  oddsKey?: string;
  now: Date;
  horizon: number;
  force: boolean;
  fxLog: Record<string, { inicial?: string; previa?: string; alineaciones?: string }>;
}

export async function addSecondaryLeagues(ctx: SecondaryCtx) {
  const { teams, fixtures, warnings, sources, now } = ctx;
  const nowIso = now.toISOString();
  const store = readJsonFile<Store>('secondaryFixtures.json', {});
  for (const comp of ctx.comps) {
    const info = COMPETITIONS[comp];
    const csvPath = SECONDARY_CSV[comp]?.();
    if (!info.secondary || !csvPath) continue;
    try {
      const csv = await coUkCsv(csvPath, ctx.force);
      // Temporada en curso: en el formato «extra» la última columna Season; en el resto, el archivo ya es de la temporada
      const lastSeason = csv.rows.reduce((m, r) => (r.season && r.season > m ? r.season : m), '');
      const rows = csv.rows.filter((r) => !lastSeason || r.season === lastSeason).sort((a, b) => rowAt(b).localeCompare(rowAt(a)));
      const played = rows.filter((r) => r.fthg !== undefined && r.ftag !== undefined);
      const tbl = table(played);
      const csvTeams = [...tbl.keys()];
      if (csvTeams.length < 8) { warnings.push({ level: 'warn', source: 'football-data.co.uk', message: `${info.name}: muy pocos partidos en el archivo de la temporada; liga omitida.` }); continue; }
      const src: SourceRef = { name: `football-data.co.uk — ${info.name}`, url: 'https://www.football-data.co.uk', fetchedAt: csv.fetchedAt, verification: 'verificado' };
      // Todos los equipos de la liga (los rivales también necesitan forma para el modelo)
      for (const name of csvTeams) {
        const st = tbl.get(name)!;
        const id = secondaryTeamId(comp, name);
        const recent: MatchRecord[] = played.filter((r) => r.home === name || r.away === name).slice(0, 10).map((r) => {
          const home = r.home === name;
          const opp = home ? r.away : r.home;
          const [m, o] = home ? ['h', 'a'] : ['a', 'h'];
          const g = (k: string) => (r as unknown as Record<string, number | undefined>)[k];
          return {
            date: r.date, competition: comp, opponentId: secondaryTeamId(comp, opp), opponentName: display(opp), opponentRank: tbl.get(opp)?.rank, home,
            gf: (home ? r.fthg : r.ftag) as number, ga: (home ? r.ftag : r.fthg) as number,
            xg: g(`${m}xg`), xga: g(`${o}xg`), shots: g(`${m}s`), shotsAgainst: g(`${o}s`), sot: g(`${m}st`), sotAgainst: g(`${o}st`),
            corners: g(`${m}c`), cornersAgainst: g(`${o}c`), fouls: g(`${m}f`), yellow: g(`${m}y`), red: g(`${m}r`),
          };
        });
        const s = st.size;
        teams[id] = {
          id, name: display(name), short: display(name), leagueId: comp, competitions: [comp], rank: st.rank, leagueSize: s, points: st.pts, played: st.played, goalDiff: st.gf - st.ga,
          season: { played: st.played, gf: st.gf, ga: st.ga }, recent,
          objective: st.rank <= 2 ? 'Lucha por el título / Champions (según clasificación calculada)' : st.rank <= 5 ? 'Zona europea (según clasificación calculada)' : st.rank > s - 3 ? 'Descenso: lucha por la permanencia' : 'Mitad de tabla',
          context: [`${info.name}: liga secundaria, solo para completar combinadas. Clasificación calculada con los resultados de football-data.co.uk.${comp === 'NOR' ? ' Sin tiros, córneres ni tarjetas por partido (solo resultados).' : ''}`],
          source: src,
        };
      }
      sources.push({ ...src, name: `football-data.co.uk — ${info.name} (${played.length} partidos, ${csvTeams.length} equipos${comp === 'NOR' ? ', solo resultados' : ', con xG y estadísticas'})` });

      // Calendario de los equipos elegidos (lista de eventos de The Odds API: gratis)
      const focus = new Set(info.secondary.focus);
      if (ctx.oddsKey) {
        try {
          const ev = await oaEvents(comp, ctx.oddsKey);
          for (const e of ev.data) {
            const t = new Date(e.commence_time).getTime();
            if (t < now.getTime() - 3 * 3600e3 || t > ctx.horizon) continue;
            const h = csvTeamFor(e.home_team, csvTeams), a = csvTeamFor(e.away_team, csvTeams);
            if (!(h && focus.has(h)) && !(a && focus.has(a))) continue;
            if (!h || !a) { warnings.push({ level: 'info', source: 'The Odds API', message: `${info.name}: ${e.home_team} vs ${e.away_team} sin emparejar con seguridad con los equipos del CSV (no se usa).` }); continue; }
            store[`OA-${e.id}`] = { comp, kickoff: e.commence_time, home: h, away: a };
          }
        } catch (e) {
          warnings.push({ level: 'warn', source: 'The Odds API', message: `${info.name} (calendario): ${(e as Error).message}` });
        }
      }

      // Partidos guardados de esta liga: próximos, en juego o terminados hace < 10 días (para liquidar el histórico)
      for (const [id, s] of Object.entries(store)) {
        if (s.comp !== comp) continue;
        const t = new Date(s.kickoff).getTime();
        if (now.getTime() - t > 10 * 86400e3) { delete store[id]; continue; }
        if (t > ctx.horizon || fixtures.some((f) => f.id === id)) continue;
        const res = played.find((r) => r.home === s.home && r.away === s.away && Math.abs(new Date(`${r.date}T12:00:00Z`).getTime() - t) < 36 * 3600e3);
        // Sin resultado todavía: «en juego» hasta 30 h después del inicio (API-Football puede darlo por terminado antes que el CSV)
        if (!res && now.getTime() - t > 30 * 3600e3) continue;
        const status: Fixture['status'] = res ? 'finalizado' : t > now.getTime() ? 'programado' : 'en_juego';
        const homeId = secondaryTeamId(comp, s.home), awayId = secondaryTeamId(comp, s.away);
        const prev = (name: string) => played.find((r) => (r.home === name || r.away === name) && new Date(`${r.date}T12:00:00Z`).getTime() < t - 12 * 3600e3);
        const rest = (name: string) => { const p = prev(name); return p ? Math.floor((t - new Date(`${p.date}T12:00:00Z`).getTime()) / 86400e3) : undefined; };
        const last21 = (name: string) => played.filter((r) => (r.home === name || r.away === name) && t - new Date(`${r.date}T12:00:00Z`).getTime() < 21 * 86400e3 && new Date(`${r.date}T12:00:00Z`).getTime() < t - 12 * 3600e3).length;
        const log = (ctx.fxLog[id] ??= {});
        log.inicial ??= nowIso;
        const hoursTo = (t - now.getTime()) / 3.6e6;
        if (hoursTo <= 48 && hoursTo > -2) log.previa = nowIso;
        fixtures.push({
          id, competition: comp, kickoff: s.kickoff, homeId, awayId, stage: 'Liga secundaria · solo para completar combinadas', status,
          score: res ? { home: res.fthg as number, away: res.ftag as number } : undefined,
          restDaysHome: rest(s.home), restDaysAway: rest(s.away), matchesLast21Home: last21(s.home), matchesLast21Away: last21(s.away),
          updates: log, lineups: { home: { teamId: homeId, status: 'sin_datos', starters: [] }, away: { teamId: awayId, status: 'sin_datos', starters: [] } },
          sources: [{ name: 'The Odds API (calendario)', fetchedAt: nowIso, verification: 'no_verificado', note: 'Liga secundaria: calendario de la casa de apuestas; resultado de football-data.co.uk' }],
        });
      }
      // Similaridad mínima de seguridad: el equipo elegido debe existir en el CSV
      for (const f of info.secondary.focus) if (!csvTeams.includes(f) && !csvTeams.some((t) => teamSimilarity(t, f) >= 0.9))
        warnings.push({ level: 'info', source: 'football-data.co.uk', message: `${info.name}: no aparece «${f}» en el archivo de la temporada.` });
    } catch (e) {
      warnings.push({ level: 'warn', source: 'football-data.co.uk', message: `${info.name}: ${(e as Error).message}` });
    }
  }
  writeJsonFile('secondaryFixtures.json', store);
}

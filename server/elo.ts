// Elo propio: reúne resultados de fuentes que ya usamos y calcula el Elo de cada club en cada actualización.
//  - Historia: CSV de football-data.co.uk (3 temporadas) de 14 ligas, entre ellas Escocia, Bélgica, Grecia, Austria y Polonia.
//  - Día a día: los partidos de ayer y hoy de API-Football (la misma consulta por fecha que ya se hace; trae todas
//    las ligas del mundo). Se guardan los resultados de Champions, Europa y Conference League y de las ligas donde
//    juegan sus equipos (Croacia, Chequia, Hungría…), porque el plan gratuito solo da ayer, hoy y mañana.
// No se lee ninguna web: solo CSV públicos y la API que ya tenemos contratada (gratis).
import { COMPETITIONS, type CompetitionId, type Team } from '../src/types';
import { DEFAULT_GOALS_PER_ELO, ELO_SETTLED, LEAGUE_BASE, fitGoalsPerElo, runElo, seasonOf, type EloMatch } from '../src/lib/elo';
import { coUkCsvLong } from './providers/footballDataCoUk';
import { afFixturesByDate, type AfFixture } from './providers/apiFootball';
import { bestTeam, readJsonFile, writeJsonFile } from './util';

/** Ligas con CSV de temporada (mmz4281/AAAA/DIV.csv) y ligas «extra» con un solo archivo (new/DIV.csv). */
const MAIN_DIVS = ['E0', 'SP1', 'I1', 'D1', 'F1', 'P1', 'N1', 'B1', 'T1', 'G1', 'SC0'];
const EXTRA_DIVS = ['AUT', 'POL', 'NOR'];
const SEASONS = 3;
/** Ligas de API-Football que ya cubren los CSV (sus resultados no se cuentan dos veces; sirven para enlazar nombres). */
const AF_TO_DIV: Record<number, string> = { 39: 'E0', 140: 'SP1', 135: 'I1', 78: 'D1', 61: 'F1', 94: 'P1', 88: 'N1', 144: 'B1', 203: 'T1', 197: 'G1', 179: 'SC0', 218: 'AUT', 106: 'POL', 103: 'NOR' };
/** Champions, Europa League y Conference League en API-Football. */
const EURO_AF = new Set([2, 3, 848]);
/** Primeras divisiones (API-Football) donde suelen jugar equipos de competiciones europeas; se amplía sola. */
const SEED_TRACKED = [345, 119, 207, 333, 210, 113, 286, 318, 271, 383, 283, 332, 373, 172, 419, 389, 342];
/** Liga de nuestra app → división de los CSV. */
const COMP_DIV: Partial<Record<CompetitionId, string>> = { PL: 'E0', PD: 'SP1', BL1: 'D1', SA: 'I1', FL1: 'F1', PPL: 'P1', DED: 'N1', TSL: 'T1', NOR: 'NOR' };

interface AfRes { d: string; lg: number; h: number; a: number; hg: number; ag: number }
interface Store {
  /** Resultados guardados (id de partido de API-Football) */
  results: Record<string, AfRes>;
  /** Ligas de API-Football cuyos resultados se guardan */
  tracked: number[];
  /** Equipos vistos en competiciones europeas */
  euroTeams: number[];
  /** Liga doméstica de cada equipo de API-Football */
  teamLeague: Record<string, number>;
  /** Nombre de cada equipo de API-Football y, si juega en una liga con CSV, su división */
  teams: Record<string, { name: string; div?: string }>;
}

const FINISHED = new Set(['FT', 'AET', 'PEN']);
/** Abreviaturas de los CSV que no se parecen al nombre completo. */
const CO_ALIAS: Record<string, string> = {
  'Sp Lisbon': 'Sporting Clube de Portugal Lisbon CP', 'Sp Braga': 'Sporting Clube de Braga SC', Guimaraes: 'Vitoria SC Guimaraes',
  'Ath Madrid': 'Atletico de Madrid', 'Ath Bilbao': 'Athletic Club Bilbao', 'Man City': 'Manchester City', 'Man United': "Manchester United",
  "Nott'm Forest": 'Nottingham Forest', 'Sociedad': 'Real Sociedad', 'Betis': 'Real Betis', 'Vallecano': 'Rayo Vallecano',
  'Ein Frankfurt': 'Eintracht Frankfurt', "M'gladbach": 'Borussia Monchengladbach', 'St Pauli': 'FC St. Pauli',
  'Paris SG': 'Paris Saint-Germain', 'Bodo/Glimt': 'FK Bodo/Glimt', Basaksehir: 'Istanbul Basaksehir', Buyuksehyr: 'Istanbul Basaksehir',
  Goztep: 'Goztepe', Olympiakos: 'Olympiakos Piraeus',
};
/** Quita tildes y letras especiales (ø, ı, ł…) para comparar nombres de fuentes distintas. */
export const fold = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ı/g, 'i').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').replace(/ß/g, 'ss');
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Guarda lo útil de una respuesta de API-Football por fecha (resultados y qué ligas seguir). */
export function recordAfFixtures(list: AfFixture[], store: Store) {
  const euro = new Set(store.euroTeams);
  const tracked = new Set(store.tracked);
  for (const f of list) if (EURO_AF.has(f.league.id)) { euro.add(f.teams.home.id); euro.add(f.teams.away.id); }
  for (const f of list) {
    const lg = f.league.id;
    const regular = /^Regular Season/i.test(f.league.round ?? '');
    for (const t of [f.teams.home, f.teams.away]) {
      const prev = store.teams[t.id];
      store.teams[t.id] = { name: t.name, div: AF_TO_DIV[lg] ?? prev?.div };
      if (regular && !EURO_AF.has(lg)) store.teamLeague[t.id] = lg;
    }
    // Liga doméstica de un equipo europeo que no está en los CSV: se empieza a seguir
    if (regular && !AF_TO_DIV[lg] && !EURO_AF.has(lg) && (euro.has(f.teams.home.id) || euro.has(f.teams.away.id))) tracked.add(lg);
  }
  for (const f of list) {
    const lg = f.league.id;
    const ft = f.score?.fulltime;
    if (!FINISHED.has(f.fixture.status.short) || ft?.home == null || ft?.away == null) continue;
    const regular = /^Regular Season/i.test(f.league.round ?? '');
    if (!EURO_AF.has(lg) && !(tracked.has(lg) && regular)) continue;
    store.results[f.fixture.id] = { d: f.fixture.date.slice(0, 10), lg, h: f.teams.home.id, a: f.teams.away.id, hg: ft.home, ag: ft.away };
  }
  store.euroTeams = [...euro];
  store.tracked = [...tracked];
}

export interface EloInfo { goalsPerElo: number; matches: number; teams: number; updatedAt: string }

/**
 * Calcula el Elo y lo pone en los equipos de la instantánea (team.elo). Devuelve la calibración y el alcance.
 * Avisos y errores no detienen la actualización: sin Elo el modelo funciona como antes.
 */
export async function buildElo(teams: Record<string, Team>, afKey: string | undefined, now: Date, warn: (m: string) => void): Promise<EloInfo | undefined> {
  const store = readJsonFile<Store>('eloStore.json', { results: {}, tracked: SEED_TRACKED, euroTeams: [], teamLeague: {}, teams: {} });
  for (const id of SEED_TRACKED) if (!store.tracked.includes(id)) store.tracked.push(id);

  // 1) Ayer y hoy en API-Football (misma consulta que la instantánea: suele estar ya en caché)
  if (afKey) {
    for (const d of [new Date(now.getTime() - 86400e3), now]) {
      try { recordAfFixtures((await afFixturesByDate(ymd(d), afKey, false)).data.response, store); } catch (e) { warn(`API-Football ${ymd(d)}: ${(e as Error).message}`); }
    }
  }
  const cutoff = ymd(new Date(now.getTime() - 400 * 86400e3));
  for (const [id, r] of Object.entries(store.results)) if (r.d < cutoff) delete store.results[id];
  writeJsonFile('eloStore.json', store);

  // 2) Historia de los CSV: 3 temporadas (las pasadas no cambian: caché larga)
  const cur = seasonOf(ymd(now));
  const matches: EloMatch[] = [];
  const names = new Map<string, string>(); // clave → nombre
  const divOf = new Map<string, string>();
  const firstSeen = new Map<string, string>();
  const divStart = new Map<string, string>();
  const addCo = (div: string, date: string, home: string, away: string, hg?: number, ag?: number) => {
    if (hg === undefined || ag === undefined) return;
    const h = `co:${div}:${home}`, a = `co:${div}:${away}`;
    for (const [k, n] of [[h, home], [a, away]]) { names.set(k, n); divOf.set(k, div); if (!firstSeen.has(k) || date < firstSeen.get(k)!) firstSeen.set(k, date); }
    if (!divStart.has(div) || date < divStart.get(div)!) divStart.set(div, date);
    matches.push({ date, home: h, away: a, hg, ag });
  };
  const code = (y: number) => `${String(y).slice(2)}${String(y + 1).slice(2)}`;
  for (const div of MAIN_DIVS) {
    for (let y = cur - SEASONS + 1; y <= cur; y++) {
      try {
        const r = await coUkCsvLong(`mmz4281/${code(y)}/${div}.csv`, y === cur ? 720 : 30 * 1440);
        for (const row of r.rows) addCo(div, row.date, row.home, row.away, row.fthg, row.ftag);
      } catch (e) { warn(`football-data.co.uk ${div} ${code(y)}: ${(e as Error).message}`); }
    }
  }
  const from = `${cur - SEASONS + 1}-07-01`;
  for (const div of EXTRA_DIVS) {
    try {
      const r = await coUkCsvLong(`new/${div}.csv`, 720);
      for (const row of r.rows) if (row.date >= from) addCo(div, row.date, row.home, row.away, row.fthg, row.ftag);
    } catch (e) { warn(`football-data.co.uk ${div}: ${(e as Error).message}`); }
  }

  // 3) Equipos de API-Football → clave: los de ligas con CSV se enlazan con su nombre del CSV
  const coByDiv = new Map<string, string[]>();
  for (const [k, d] of divOf) { if (!coByDiv.has(d)) coByDiv.set(d, []); coByDiv.get(d)!.push(k); }
  const allCo = [...divOf.keys()];
  const afKey2 = new Map<number, string>();
  const nm = (k: string) => fold(CO_ALIAS[names.get(k)!] ?? names.get(k)!);
  // Nombre idéntico (sin tildes ni mayúsculas) primero; si no, el más parecido sin ambigüedad
  const match = (name: string, pool: string[], min: number) => {
    const f = fold(name).toLowerCase();
    return pool.find((k) => nm(k).toLowerCase() === f) ?? bestTeam(fold(name), pool, nm, min);
  };
  const keyOfAf = (id: number): string => {
    if (afKey2.has(id)) return afKey2.get(id)!;
    const t = store.teams[id];
    let k: string | undefined;
    if (t?.div) k = match(t.name, coByDiv.get(t.div) ?? [], 0.7);
    // Equipo europeo de una liga con CSV que aún no hemos visto en su liga: parecido de nombre exigente
    if (!k && t && !store.teamLeague[id]) k = match(t.name, allCo, 0.85);
    k ??= `af:${id}`;
    if (k.startsWith('af:') && t) names.set(k, t.name);
    afKey2.set(id, k);
    return k;
  };
  for (const r of Object.values(store.results)) {
    const h = keyOfAf(r.h), a = keyOfAf(r.a);
    if (!EURO_AF.has(r.lg) && (h.startsWith('co:') || a.startsWith('co:'))) continue; // liga ya cubierta por los CSV
    matches.push({ date: r.d, home: h, away: a, hg: r.hg, ag: r.ag, euro: EURO_AF.has(r.lg) });
  }

  // 4) Nuestros equipos → clave (para leer su Elo y para los partidos europeos de su forma reciente)
  const keyNames = [...names.keys()];
  const teamKey = new Map<string, string>();
  for (const t of Object.values(teams)) {
    const div = COMP_DIV[t.leagueId];
    const pool = div ? coByDiv.get(div) ?? [] : keyNames;
    const k = match(t.name, pool, div ? 0.7 : 0.8) ?? (t.short !== t.name ? match(t.short, pool, div ? 0.7 : 0.8) : undefined);
    if (k) teamKey.set(t.id, k);
    // Equipo de una liga sin CSV (Chequia, Ucrania, Croacia…): su Elo sale solo de sus partidos europeos
    else if (!div && t.recent.some((r) => COMPETITIONS[r.competition]?.europe)) { teamKey.set(t.id, `app:${t.id}`); names.set(`app:${t.id}`, t.name); }
  }
  // Partidos europeos de esta temporada que ya están en la forma reciente (football-data.org): cubren lo anterior al
  // registro diario. Sin duplicar: mismo día y mismos equipos cuentan una vez.
  const seen = new Set(matches.filter((m) => m.euro).map((m) => `${m.date}|${[m.home, m.away].sort().join('|')}`));
  for (const t of Object.values(teams)) {
    const k = teamKey.get(t.id);
    if (!k) continue;
    for (const r of t.recent) {
      if (!COMPETITIONS[r.competition]?.europe) continue;
      const opp = teamKey.get(r.opponentId) ?? match(r.opponentName, keyNames, 0.85);
      if (!opp) continue;
      const [h, a] = r.home ? [k, opp] : [opp, k];
      const id = `${r.date.slice(0, 10)}|${[h, a].sort().join('|')}`;
      if (seen.has(id)) continue;
      seen.add(id);
      matches.push({ date: r.date.slice(0, 10), home: h, away: a, hg: r.home ? r.gf : r.ga, ag: r.home ? r.ga : r.gf, euro: true });
    }
  }

  // 5) Cálculo
  const leagueOf = (k: string) => (k.startsWith('co:') ? divOf.get(k)! : store.teamLeague[k.slice(3)] ? `af:${store.teamLeague[k.slice(3)]}` : 'desconocida');
  // Recién ascendidos (aparecen en la liga después de su primera temporada en los CSV): empiezan 100 puntos por debajo
  const startOf = (k: string) => {
    if (!k.startsWith('co:')) return undefined;
    const d = divOf.get(k)!, s = divStart.get(d)!, f = firstSeen.get(k)!;
    return Date.parse(f) - Date.parse(s) > 200 * 86400e3 ? (LEAGUE_BASE[d] ?? 1400) - 100 : undefined;
  };
  const run = runElo(matches, leagueOf, startOf, `${cur - 1}-07-01`);
  const goalsPerElo = fitGoalsPerElo(run.calib) ?? DEFAULT_GOALS_PER_ELO;
  let attached = 0;
  for (const t of Object.values(teams)) {
    const k = teamKey.get(t.id);
    const e = k ? run.teams.get(k) : undefined;
    if (!e) { delete t.elo; continue; }
    t.elo = { rating: Math.round(e.elo), n: e.n, provisional: e.n < ELO_SETTLED };
    attached++;
  }
  if (!attached) warn('Ningún equipo de la instantánea se pudo enlazar con el Elo.');
  return { goalsPerElo, matches: matches.length, teams: run.teams.size, updatedAt: now.toISOString() };
}

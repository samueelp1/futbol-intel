// Registro partido a partido de LaLiga y la Serie A construido a partir de los TOTALES de temporada de sus webs
// oficiales: en cada actualización se guardan los totales de cada jugador; cuando la web suma un partido más a un
// equipo, la diferencia entre los totales nuevos y los guardados son los datos de cada jugador en ese partido
// (minutos, titular, goles, asistencias, amarillas, tiros y tiros a puerta).
// Solo se atribuye cuando el salto es de UN partido: si el servidor estuvo apagado varias jornadas, ese tramo se
// pierde (se toma como nueva base) y se avisa. Nada se inventa: sin registro se usa la proporción de la temporada.
import type { CompetitionId, FootLog, Player, SourceRef, Team } from '../src/types';
import type { LeagueSeason, LeagueTotals } from './providers/leagueStats';
import { readJsonFile, writeJsonFile } from './util';

/** Partido terminado (identificadores de la app) */
export interface FinishedMatch { id: string; at: string; homeId: string; awayId: string }

/** [partidos, titularidades, minutos, goles, asistencias, amarillas, tiros, tiros a puerta, id del equipo en la app] */
type Tot = [number, number, number, number, number, number, number, number, string];
export interface LeagueStore {
  season: number;
  /** Partidos del equipo según la web oficial en la última actualización */
  teams: Record<string, { gp: number; at: string }>;
  totals: Record<string, Tot>;
  logs: Record<string, FootLog[]>;
  /** Partidos del equipo que ya están en el registro (en orden) */
  teamFx: Record<string, { id: string; at: string }[]>;
}
type Store = Partial<Record<CompetitionId, LeagueStore>>;
const FILE = 'league_logs.json';
const MAX_LOGS = 60;

const tot = (r: LeagueTotals, teamId: string): Tot => [r.games, r.starts, r.minutes, r.goals, r.assists, r.yellow, r.shots, r.sot, teamId];

/** Elige, para cada equipo de la app, el nombre de la web con más jugadores (descarta filiales y homónimos). */
function groupByTeam(data: LeagueSeason, teamOf: (name: string) => Team | undefined) {
  const byName = new Map<string, LeagueTotals[]>();
  for (const r of data.rows) byName.set(r.team, [...(byName.get(r.team) ?? []), r]);
  const rows = new Map<string, LeagueTotals[]>();
  const primary = new Map<string, string>();
  for (const [name, list] of byName) {
    const t = teamOf(name);
    if (!t) continue;
    rows.set(t.id, [...(rows.get(t.id) ?? []), ...list]);
    const cur = primary.get(t.id);
    if (!cur || (byName.get(cur)?.length ?? 0) < list.length) primary.set(t.id, name);
  }
  const gp = new Map<string, number>();
  for (const [tid, name] of primary) { const g = data.teamGames.get(name); if (g) gp.set(tid, g); }
  return { rows, gp };
}

/**
 * Actualiza el registro con los totales nuevos. Devuelve el estado guardado, cuántos registros jugador-partido se
 * añadieron y los equipos con jornadas que no se pudieron atribuir.
 */
export function updateLeagueLogs(
  comp: CompetitionId, season: number, data: LeagueSeason, teamOf: (name: string) => Team | undefined, finished: FinishedMatch[], nowIso: string,
  store: Store = readJsonFile<Store>(FILE, {}), persist = true,
): { st: LeagueStore; gp: Map<string, number>; rows: Map<string, LeagueTotals[]>; added: number; gaps: string[] } {
  let st = store[comp];
  if (!st || st.season !== season) st = { season, teams: {}, totals: {}, logs: {}, teamFx: {} };
  const { rows, gp } = groupByTeam(data, teamOf);
  let added = 0;
  const gaps: string[] = [];
  for (const [teamId, list] of rows) {
    const g = gp.get(teamId);
    if (!g) continue;
    const prev = st.teams[teamId];
    const save = () => { for (const r of list) st!.totals[r.srcId] = tot(r, teamId); st!.teams[teamId] = { gp: g, at: nowIso }; };
    if (!prev || g <= prev.gp) { save(); continue; }
    const tm = finished.filter((m) => m.homeId === teamId || m.awayId === teamId).sort((a, b) => a.at.localeCompare(b.at));
    // La web ya cuenta un partido que el calendario aún no da por terminado: se espera a la siguiente actualización
    if (tm.length < g) continue;
    if (g === prev.gp + 1) {
      const m = tm[g - 1];
      const fxList = (st.teamFx[teamId] ??= []);
      if (!fxList.some((x) => x.id === m.id)) {
        const opp = m.homeId === teamId ? m.awayId : m.homeId;
        for (const r of list) {
          const p = st.totals[r.srcId];
          // Base: los totales guardados del mismo equipo; un jugador que aparece por primera vez solo si es su primer partido
          const base: Tot | undefined = p && p[8] === teamId ? p : !p && r.games <= 1 ? [0, 0, 0, 0, 0, 0, 0, 0, teamId] : undefined;
          if (!base) continue;
          const d = tot(r, teamId).slice(0, 8).map((v, i) => (v as number) - (base[i] as number));
          const [games, starts, min, goals, assists, yellow, shots, sot] = d;
          // Solo jugadores que jugaron ese partido y con diferencias coherentes con un único partido
          if (games !== 1 || min <= 0 || min > 130 || starts < 0 || starts > 1 || d.some((v) => v < 0)) continue;
          const L = (st.logs[r.srcId] ??= []);
          L.push([m.at, opp, m.homeId === teamId ? 1 : 0, min, starts, goals, assists, yellow, shots, sot]);
          if (L.length > MAX_LOGS) L.splice(0, L.length - MAX_LOGS);
          added++;
        }
        fxList.push({ id: m.id, at: m.at });
        if (fxList.length > MAX_LOGS) fxList.splice(0, fxList.length - MAX_LOGS);
      }
    } else gaps.push(teamId);
    save();
  }
  store[comp] = st;
  if (persist) writeJsonFile(FILE, store);
  return { st, gp, rows, added, gaps };
}

/**
 * Jugadores de la app a partir de los totales y el registro. Titularidad prevista: los partidos registrados pesan
 * ×0,65 por partido hacia atrás (como en la Premier, donde se validó); los anteriores al registro cuentan con la
 * proporción de titularidades del resto de la temporada.
 */
export function leaguePlayers(
  prefix: string, st: LeagueStore, rows: Map<string, LeagueTotals[]>, gp: Map<string, number>, teams: Record<string, Team>, src: SourceRef,
): Player[] {
  const out: Player[] = [];
  for (const [teamId, list] of rows) {
    const team = teams[teamId];
    const teamGp = gp.get(teamId) ?? team?.played ?? 0;
    const fx = st.teamFx[teamId] ?? [];
    for (const r of list) {
      if (r.minutes <= 0) continue;
      const logs = st.logs[r.srcId] ?? [];
      const byAt = new Map(logs.map((l) => [l[0], l]));
      const n = fx.length;
      let w = 0, sw = 0, loggedStarts = 0;
      fx.forEach((f, i) => { const wi = Math.pow(0.65, n - 1 - i); const s = byAt.get(f.at)?.[4] ?? 0; w += wi; sw += wi * s; loggedStarts += s; });
      const restGames = teamGp - n;
      const shareRest = restGames > 0 ? Math.min(1, Math.max(0, (r.starts - loggedStarts) / restGames)) : teamGp ? Math.min(1, r.starts / teamGp) : 0;
      const prior = Math.pow(0.65, n) / 0.35;
      const sp = (sw + shareRest * prior) / (w + prior);
      const startMins = logs.filter((l) => l[4] === 1).slice(-6).map((l) => l[3]);
      const minutesIfStart = startMins.length >= 3
        ? Math.round(startMins.reduce((a, b) => a + b, 0) / startMins.length)
        : r.starts ? Math.round((r.minutes - 20 * r.subsOn) / r.starts) : 75;
      out.push({
        id: `${prefix}-${r.srcId}`, name: r.name, aliases: r.aliases, teamId, position: r.position,
        apps: r.games, starts: r.starts, minutes: r.minutes, goals: r.goals, xg: r.xg, shots: r.shots, sot: r.sot,
        assists: r.assists, yellow: r.yellow, red: r.red, fouls: r.fouls, penaltyTaker: r.penaltyGoals > 0 || undefined,
        startProb: +Math.min(0.97, sp).toFixed(2), startProbEstimated: true,
        minutesIfStart: Math.max(55, Math.min(90, minutesIfStart)),
        last5Minutes: n ? fx.slice(-5).map((f) => byAt.get(f.at)?.[3] ?? 0) : undefined,
        logs: logs.length ? logs : undefined,
        source: src,
      });
    }
  }
  return out;
}

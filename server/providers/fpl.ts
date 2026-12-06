// Fantasy Premier League — API pública y gratuita de la propia Premier League (sin clave).
// bootstrap-static: todos los jugadores con minutos, titularidades, goles, xG, asistencias, xA, tarjetas,
// paradas y su estado de disponibilidad (lesionado, sancionado, duda) con la nota oficial.
import { cachedJson } from '../util';

const URL_BOOT = 'https://fantasy.premierleague.com/api/bootstrap-static/';

export interface FplTeam { id: number; name: string; short_name: string }
export interface FplElement {
  id: number;
  /** Identificador Opta (el mismo que usa premierleague.com) */
  code: number;
  web_name: string;
  first_name: string;
  second_name: string;
  team: number;
  element_type: number; // 1 POR, 2 DEF, 3 MED, 4 DEL
  status: string; // a disponible, d duda, i lesionado, s sancionado, u no disponible, n no elegible
  news: string;
  news_added: string | null;
  chance_of_playing_next_round: number | null;
  minutes: number;
  starts: number;
  goals_scored: number;
  assists: number;
  expected_goals: string;
  expected_assists: string;
  yellow_cards: number;
  red_cards: number;
  saves: number;
  clean_sheets: number;
  goals_conceded: number;
  penalties_order: number | null;
}
export interface FplBoot { teams: FplTeam[]; elements: FplElement[] }

/** Caché 3 h (el estado de lesiones se actualiza varias veces al día). */
export const fplBootstrap = (force: boolean) =>
  cachedJson<FplBoot>('Fantasy Premier League', URL_BOOT, { 'User-Agent': 'Mozilla/5.0 (football-betting-intelligence; uso personal)' }, 180, force);

// ---------- xG por partido (equipo) ----------
const BASE = 'https://fantasy.premierleague.com/api';
const UA = { 'User-Agent': 'Mozilla/5.0 (football-betting-intelligence; uso personal)' };

interface FplFixture { id: number; event: number | null; team_h: number; team_a: number; kickoff_time: string | null; finished: boolean }
interface FplLive {
  elements: {
    id: number;
    stats: { minutes: number; expected_goals: string; starts: number; goals_scored: number; assists: number; yellow_cards: number };
    explain?: { fixture: number; stats: { identifier: string; value: number }[] }[];
  }[];
}

export interface TeamXgRow { home: string; away: string; at: string; hxg: number; axg: number }

/**
 * xG y xGA de cada partido terminado de la Premier: suma del xG (Opta, vía FPL) de los jugadores de cada equipo
 * en esa jornada. Una petición por jornada; las jornadas cerradas se guardan 7 días, la última 1 h.
 * En jornadas dobles (un equipo juega dos partidos) no se puede repartir el xG por partido: se omiten.
 */
export async function fplTeamXg(force: boolean): Promise<{ rows: TeamXgRow[]; fetchedAt: string; gameweeks: number; skippedDouble: number }> {
  const boot = await fplBootstrap(false);
  const fx = await cachedJson<FplFixture[]>('Fantasy Premier League', `${BASE}/fixtures/`, UA, 180, force);
  const teamName = new Map(boot.data.teams.map((t) => [t.id, t.name]));
  const playerTeam = new Map(boot.data.elements.map((e) => [e.id, e.team]));
  const done = fx.data.filter((f) => f.finished && f.event && f.kickoff_time);
  const gws = [...new Set(done.map((f) => f.event as number))].sort((a, b) => a - b);
  const latest = gws[gws.length - 1];
  const rows: TeamXgRow[] = [];
  let skippedDouble = 0;
  for (const gw of gws) {
    const live = await cachedJson<FplLive>('Fantasy Premier League', `${BASE}/event/${gw}/live/`, UA, gw === latest ? 60 : 7 * 1440, false);
    const xgTeam = new Map<number, number>();
    for (const el of live.data.elements) {
      const t = playerTeam.get(el.id);
      if (!t || !el.stats.minutes) continue;
      xgTeam.set(t, (xgTeam.get(t) ?? 0) + (Number(el.stats.expected_goals) || 0));
    }
    const gwFx = done.filter((f) => f.event === gw);
    const games = new Map<number, number>();
    for (const f of gwFx) for (const t of [f.team_h, f.team_a]) games.set(t, (games.get(t) ?? 0) + 1);
    for (const f of gwFx) {
      if (games.get(f.team_h) !== 1 || games.get(f.team_a) !== 1) { skippedDouble++; continue; }
      rows.push({ home: teamName.get(f.team_h) ?? '', away: teamName.get(f.team_a) ?? '', at: f.kickoff_time as string, hxg: +(xgTeam.get(f.team_h) ?? 0).toFixed(2), axg: +(xgTeam.get(f.team_a) ?? 0).toFixed(2) });
    }
  }
  return { rows, fetchedAt: fx.fetchedAt, gameweeks: gws.length, skippedDouble };
}

// ---------- Registro jugador-partido ----------
export interface FplMatchLog {
  element: number;
  fixture: number;
  /** Equipo FPL del jugador en ese partido y rival */
  team: number;
  opp: number;
  home: boolean;
  at: string;
  min: number;
  start: boolean;
  goals: number;
  assists: number;
  yellow: number;
}

/**
 * Minutos, titularidad, goles, asistencias y amarillas de cada jugador en cada partido terminado de la Premier.
 * Mismas peticiones (y caché) que el xG por partido: una por jornada. En jornadas dobles se usa el desglose
 * por partido de FPL («explain»); ahí la titularidad se aproxima por minutos (≥ 60).
 */
export async function fplMatchLogs(force: boolean): Promise<{ logs: FplMatchLog[]; teamFixtures: Map<number, { id: number; at: string }[]>; fetchedAt: string }> {
  const fx = await cachedJson<FplFixture[]>('Fantasy Premier League', `${BASE}/fixtures/`, UA, 180, force);
  const done = fx.data.filter((f) => f.finished && f.event && f.kickoff_time);
  const byId = new Map(done.map((f) => [f.id, f]));
  const gws = [...new Set(done.map((f) => f.event as number))].sort((a, b) => a - b);
  const latest = gws[gws.length - 1];
  const logs: FplMatchLog[] = [];
  for (const gw of gws) {
    const live = await cachedJson<FplLive>('Fantasy Premier League', `${BASE}/event/${gw}/live/`, UA, gw === latest ? 60 : 7 * 1440, false);
    for (const el of live.data.elements) {
      const ex = el.explain ?? [];
      for (const x of ex) {
        const f = byId.get(x.fixture);
        if (!f) continue;
        const v = (id: string) => x.stats.find((s) => s.identifier === id)?.value ?? 0;
        const min = v('minutes');
        if (!min) continue;
        // ¿De qué equipo es? En un partido solo puede ser de uno de los dos; FPL no lo dice en «explain»:
        // se deduce después con el equipo actual del jugador (traspasos a mitad de temporada: se descarta).
        logs.push({
          element: el.id, fixture: f.id, team: 0, opp: 0, home: false, at: f.kickoff_time as string, min,
          start: ex.length === 1 ? el.stats.starts > 0 : min >= 60, goals: v('goals_scored'), assists: v('assists'), yellow: v('yellow_cards'),
        });
      }
    }
  }
  const boot = await fplBootstrap(false);
  const teamOf = new Map(boot.data.elements.map((e) => [e.id, e.team]));
  const out: FplMatchLog[] = [];
  for (const l of logs) {
    const f = byId.get(l.fixture)!;
    const t = teamOf.get(l.element);
    if (t !== f.team_h && t !== f.team_a) continue; // jugó con otro equipo (traspaso): no cuenta para el actual
    out.push({ ...l, team: t, opp: t === f.team_h ? f.team_a : f.team_h, home: t === f.team_h });
  }
  const teamFixtures = new Map<number, { id: number; at: string }[]>();
  for (const f of done) for (const t of [f.team_h, f.team_a]) teamFixtures.set(t, [...(teamFixtures.get(t) ?? []), { id: f.id, at: f.kickoff_time as string }]);
  for (const v of teamFixtures.values()) v.sort((a, b) => a.at.localeCompare(b.at));
  return { logs: out, teamFixtures, fetchedAt: fx.fetchedAt };
}

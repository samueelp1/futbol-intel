// Elo propio de clubes: calculado por nosotros con los resultados que ya descargamos (football-data.co.uk y
// API-Football). Sirve para comparar equipos de ligas distintas (Champions, Europa League) y para dar una fuerza
// estimada a equipos de los que no tenemos forma reciente. Todo es cálculo puro: sin red, sin estado.

/** Ventaja de jugar en casa, en puntos Elo (valor habitual en Elo de clubes). */
export const ELO_HFA = 65;
/** Velocidad de actualización: ligas y competiciones europeas (estas pesan más porque calibran unas ligas con otras). */
export const ELO_K = { liga: 20, europa: 30 };
/** Al empezar cada temporada (1 de julio) los equipos se acercan un 10 % a la media de su liga. */
export const SEASON_REGRESSION = 0.1;
/** Partidos procesados a partir de los cuales el Elo de un equipo se considera asentado. */
export const ELO_SETTLED = 10;

/**
 * Elo de partida de cada liga (SUPUESTO, no dato): aproximación al nivel medio de cada liga, ordenado según el
 * coeficiente UEFA por países. Las ligas con historia en football-data.co.uk lo corrigen enseguida dentro de la liga;
 * el nivel ENTRE ligas solo se corrige con los partidos europeos.
 */
export const LEAGUE_BASE: Record<string, number> = {
  // football-data.co.uk
  E0: 1780, SP1: 1720, I1: 1700, D1: 1690, F1: 1640, P1: 1590, N1: 1580, B1: 1560, T1: 1540,
  G1: 1520, AUT: 1520, SC0: 1490, NOR: 1480, POL: 1470,
  // API-Football (id de liga)
  'af:345': 1500, 'af:119': 1500, 'af:207': 1480, 'af:333': 1460, 'af:210': 1460, 'af:113': 1440,
  'af:286': 1430, 'af:318': 1430, 'af:271': 1420, 'af:383': 1420, 'af:283': 1400, 'af:332': 1390,
  'af:373': 1380, 'af:172': 1380, 'af:419': 1330, 'af:389': 1300, 'af:342': 1260,
};
/** Liga desconocida (equipo visto solo en Europa o en una liga sin valor de partida). */
export const UNKNOWN_BASE = 1400;

export interface EloMatch {
  date: string; // yyyy-mm-dd
  home: string; // clave del equipo
  away: string;
  hg: number;
  ag: number;
  /** Competición europea: K mayor; mueve el nivel entre ligas */
  euro?: boolean;
}

export interface EloTeam { elo: number; n: number; league: string; last: string }

/** Puntuación esperada del local con una diferencia Elo `dr` (ya incluida la ventaja de campo). */
export const expectedScore = (dr: number) => 1 / (1 + Math.pow(10, -dr / 400));

/** Multiplicador por diferencia de goles (Elo mundial de selecciones): ganar 4-0 cuenta más que 1-0. */
export function marginMult(gd: number) {
  const d = Math.abs(gd);
  return d <= 1 ? 1 : d === 2 ? 1.5 : (11 + d) / 8;
}

export interface EloRun {
  teams: Map<string, EloTeam>;
  /** Pares (diferencia Elo antes del partido, diferencia de goles) de los partidos recientes, para calibrar */
  calib: { dr: number; gd: number }[];
}

/**
 * Recorre los partidos en orden de fecha y devuelve el Elo de cada equipo.
 * `leagueOf(clave)` da la liga del equipo (para su Elo de partida y la regresión de temporada); `startOf(clave)`
 * puede dar un Elo de partida distinto (p. ej. recién ascendidos); `calibFrom` fija desde qué fecha se guardan
 * pares para calibrar goles por punto Elo.
 */
export function runElo(matches: EloMatch[], leagueOf: (key: string) => string, startOf?: (key: string, date: string) => number | undefined, calibFrom = '0000'): EloRun {
  const teams = new Map<string, EloTeam>();
  const calib: { dr: number; gd: number }[] = [];
  const base = (league: string) => LEAGUE_BASE[league] ?? UNKNOWN_BASE;
  const get = (k: string, date: string): EloTeam => {
    let t = teams.get(k);
    if (!t) {
      const league = leagueOf(k);
      t = { elo: startOf?.(k, date) ?? base(league), n: 0, league, last: date };
      teams.set(k, t);
    }
    // Nueva temporada desde su último partido: se acerca a la media de su liga
    if (seasonOf(date) !== seasonOf(t.last)) t.elo += SEASON_REGRESSION * (base(t.league) - t.elo);
    return t;
  };
  const sorted = [...matches].sort((a, b) => a.date.localeCompare(b.date));
  for (const m of sorted) {
    if (m.home === m.away || !Number.isFinite(m.hg) || !Number.isFinite(m.ag)) continue;
    const h = get(m.home, m.date), a = get(m.away, m.date);
    const dr = h.elo - a.elo + ELO_HFA;
    const we = expectedScore(dr);
    const w = m.hg > m.ag ? 1 : m.hg === m.ag ? 0.5 : 0;
    const delta = (m.euro ? ELO_K.europa : ELO_K.liga) * marginMult(m.hg - m.ag) * (w - we);
    if (m.date >= calibFrom) calib.push({ dr, gd: m.hg - m.ag });
    h.elo += delta; a.elo -= delta;
    h.n++; a.n++;
    h.last = a.last = m.date;
  }
  return { teams, calib };
}

/** Temporada europea de una fecha: julio-junio («2026» = 2026/27). */
export const seasonOf = (date: string) => {
  const y = Number(date.slice(0, 4)), mo = Number(date.slice(5, 7));
  return mo >= 7 ? y : y - 1;
};

/** Goles de diferencia por punto Elo (mínimos cuadrados por el origen; la ventaja de campo ya va en `dr`). */
export function fitGoalsPerElo(pairs: { dr: number; gd: number }[]): number | undefined {
  if (pairs.length < 200) return undefined;
  let sxy = 0, sxx = 0;
  for (const p of pairs) { sxy += p.dr * p.gd; sxx += p.dr * p.dr; }
  return sxx ? sxy / sxx : undefined;
}

/** Valor por defecto si no hay calibración: ~1 gol de diferencia cada 170 puntos Elo. */
export const DEFAULT_GOALS_PER_ELO = 1 / 170;

/**
 * Goles esperados de cada equipo a partir del Elo: el total lo pone la media de goles de la competición (o del
 * propio modelo) y la diferencia sale del Elo.
 */
export function eloLambdas(dr: number, totalGoals: number, goalsPerElo = DEFAULT_GOALS_PER_ELO): { h: number; a: number } {
  const s = dr * goalsPerElo;
  const h = Math.min(4, Math.max(0.25, (totalGoals + s) / 2));
  const a = Math.min(4, Math.max(0.25, (totalGoals - s) / 2));
  return { h, a };
}

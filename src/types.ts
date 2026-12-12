// Modelo de datos normalizado. Tanto el modo DEMO (ficticio) como el modo EN VIVO (APIs)
// producen exactamente esta forma, de modo que la UI y los modelos no dependen del proveedor.

export type CompetitionId = 'PL' | 'PD' | 'BL1' | 'SA' | 'FL1' | 'CL' | 'EL' | 'CDR' | 'NOR' | 'PPL' | 'DED' | 'TSL';

export interface CompetitionInfo {
  id: CompetitionId;
  name: string;
  short: string;
  country: string;
  color: string;
  /** Media de goles por partido (prior; se sustituye por la media real si hay datos suficientes). */
  avgGoals: number;
  /** Multiplicador de goles del local respecto a la media por equipo. */
  homeFactor: number;
  avgCorners: number;
  avgYellow: number;
  europe: boolean;
  /**
   * Liga secundaria: solo se cargan los partidos de unos pocos equipos (`focus`) y solo sirven para completar
   * combinadas (no salen como value bets). Datos: football-data.co.uk + calendario y 1X2 de The Odds API.
   */
  secondary?: { focus: string[] };
}

export const COMPETITIONS: Record<CompetitionId, CompetitionInfo> = {
  PL: { id: 'PL', name: 'Premier League', short: 'PL', country: 'Inglaterra', color: '#7c4dff', avgGoals: 2.85, homeFactor: 1.1, avgCorners: 10.3, avgYellow: 3.9, europe: false },
  PD: { id: 'PD', name: 'LaLiga EA Sports', short: 'LaLiga', country: 'España', color: '#ff5a5f', avgGoals: 2.6, homeFactor: 1.13, avgCorners: 9.5, avgYellow: 4.9, europe: false },
  BL1: { id: 'BL1', name: 'Bundesliga', short: 'BL', country: 'Alemania', color: '#e53935', avgGoals: 3.15, homeFactor: 1.1, avgCorners: 9.6, avgYellow: 3.8, europe: false },
  SA: { id: 'SA', name: 'Serie A', short: 'SA', country: 'Italia', color: '#1e88e5', avgGoals: 2.65, homeFactor: 1.1, avgCorners: 9.8, avgYellow: 4.4, europe: false },
  FL1: { id: 'FL1', name: 'Ligue 1', short: 'L1', country: 'Francia', color: '#c0ca33', avgGoals: 2.8, homeFactor: 1.12, avgCorners: 9.4, avgYellow: 3.9, europe: false },
  CL: { id: 'CL', name: 'UEFA Champions League', short: 'UCL', country: 'Europa', color: '#26c6da', avgGoals: 3.1, homeFactor: 1.1, avgCorners: 9.9, avgYellow: 3.7, europe: true },
  EL: { id: 'EL', name: 'UEFA Europa League', short: 'UEL', country: 'Europa', color: '#ff9800', avgGoals: 2.85, homeFactor: 1.12, avgCorners: 9.7, avgYellow: 4.1, europe: true },
  // Copa del Rey: eliminatoria a partido único; calendario y cuotas desde The Odds API (football-data no la incluye gratis)
  CDR: { id: 'CDR', name: 'Copa del Rey', short: 'Copa', country: 'España', color: '#c9a227', avgGoals: 2.9, homeFactor: 1.12, avgCorners: 9.6, avgYellow: 4.6, europe: false },
  // Ligas secundarias: solo los partidos de estos equipos y solo para completar combinadas
  NOR: { id: 'NOR', name: 'Eliteserien (Noruega)', short: 'NOR', country: 'Noruega', color: '#ef5350', avgGoals: 3.0, homeFactor: 1.14, avgCorners: 10, avgYellow: 3.2, europe: false, secondary: { focus: ['Viking', 'Bodo/Glimt'] } },
  PPL: { id: 'PPL', name: 'Liga Portugal', short: 'POR', country: 'Portugal', color: '#43a047', avgGoals: 2.6, homeFactor: 1.12, avgCorners: 9.8, avgYellow: 4.8, europe: false, secondary: { focus: ['Benfica', 'Porto', 'Sp Lisbon', 'Sp Braga'] } },
  DED: { id: 'DED', name: 'Eredivisie', short: 'NED', country: 'Países Bajos', color: '#ff7043', avgGoals: 3.1, homeFactor: 1.12, avgCorners: 9.6, avgYellow: 3.4, europe: false, secondary: { focus: ['Ajax', 'PSV Eindhoven', 'Feyenoord', 'AZ Alkmaar'] } },
  TSL: { id: 'TSL', name: 'Süper Lig', short: 'TUR', country: 'Turquía', color: '#d32f2f', avgGoals: 2.8, homeFactor: 1.12, avgCorners: 9.6, avgYellow: 4.6, europe: false, secondary: { focus: ['Galatasaray', 'Fenerbahce', 'Besiktas', 'Trabzonspor'] } },
};
/** Competiciones principales (las secundarias solo completan combinadas). */
export const isSecondary = (c: CompetitionId) => !!COMPETITIONS[c]?.secondary;
export const COMPETITION_IDS = Object.keys(COMPETITIONS) as CompetitionId[];

export type Verification = 'verificado' | 'contrastado' | 'no_verificado' | 'ficticio' | 'no_disponible';

export interface SourceRef {
  name: string;
  url?: string;
  publishedAt?: string;
  fetchedAt: string;
  verification: Verification;
  note?: string;
}

export interface MatchRecord {
  date: string;
  competition: CompetitionId;
  opponentId: string;
  opponentName: string;
  opponentRank?: number;
  home: boolean;
  gf: number;
  ga: number;
  htGf?: number;
  htGa?: number;
  xg?: number;
  xga?: number;
  shots?: number;
  shotsAgainst?: number;
  sot?: number;
  sotAgainst?: number;
  bigChances?: number;
  possession?: number;
  corners?: number;
  cornersAgainst?: number;
  fouls?: number;
  yellow?: number;
  red?: number;
}

export interface TacticalProfile {
  coach: string;
  formation: string;
  /** 0-100: intensidad de presión (inverso del PPDA normalizado). */
  pressing: number;
  blockHeight: 'alto' | 'medio' | 'bajo';
  transitions: number;
  widePlay: number;
  setPieceThreat: number;
  setPieceVulnerability: number;
  possession: number;
  buildUp: 'corto' | 'mixto' | 'directo';
  strengths: string[];
  vulnerabilities: string[];
  source: SourceRef;
}

export interface Team {
  id: string;
  name: string;
  short: string;
  leagueId: CompetitionId;
  competitions: CompetitionId[];
  crest?: string;
  rank?: number;
  leagueSize?: number;
  points?: number;
  played?: number;
  goalDiff?: number;
  /** Totales de liga de la temporada (clasificación): base más estable que los últimos 10 partidos */
  season?: { played: number; gf: number; ga: number };
  objective?: string;
  coach?: string;
  coachChangeRecent?: boolean;
  context: string[];
  recent: MatchRecord[];
  /** Elo propio (calculado con los resultados descargados); provisional si lleva pocos partidos procesados */
  elo?: { rating: number; n: number; provisional: boolean };
  tactics?: TacticalProfile;
  source: SourceRef;
}

export type Position = 'GK' | 'DF' | 'MF' | 'FW';

export interface Player {
  id: string;
  name: string;
  teamId: string;
  position: Position;
  role?: string;
  apps: number;
  starts?: number;
  minutes: number;
  goals: number;
  xg?: number;
  shots?: number;
  sot?: number;
  assists: number;
  xa?: number;
  keyPasses?: number;
  chancesCreated?: number;
  bigChances?: number;
  tackles?: number;
  interceptions?: number;
  clearances?: number;
  duelsWonPct?: number;
  fouls?: number;
  errors?: number;
  yellow: number;
  red?: number;
  saves?: number;
  savePct?: number;
  goalsPrevented?: number;
  cleanSheets?: number;
  penaltyTaker?: boolean;
  /** Otras formas del nombre en otras fuentes (para cruzar alineaciones y lesiones) */
  aliases?: string[];
  /** La probabilidad de titularidad es una estimación por historial, no una alineación confirmada */
  startProbEstimated?: boolean;
  /** Minutos en los últimos 5 partidos (rendimiento/carga reciente). */
  last5Minutes?: number[];
  /** Probabilidad de ser titular en el próximo partido (undefined = desconocida). */
  startProb?: number;
  /** Minutos esperados si es titular. */
  minutesIfStart?: number;
  /** Registro partido a partido (Premier: Fantasy Premier League; LaLiga y Serie A: diferencias entre jornadas), del más antiguo al más reciente */
  logs?: FootLog[];
  source: SourceRef;
}

/** [fecha ISO, id del rival, en casa 1/0, minutos, titular 1/0, goles, asistencias, amarillas, tiros?, tiros a puerta?]
 *  (tiros y tiros a puerta solo en LaLiga y Serie A) */
export type FootLog = [string, string, number, number, number, number, number, number, number?, number?];

export type AvailabilityStatus = 'confirmado' | 'muy_probable' | 'duda' | 'no_disponible' | 'no_verificado';
export type AvailabilityType = 'lesion' | 'sancion' | 'duda' | 'recuperado' | 'rotacion';

export interface Availability {
  id: string;
  playerId?: string;
  playerName: string;
  teamId: string;
  type: AvailabilityType;
  status: AvailabilityStatus;
  detail: string;
  expectedReturn?: string;
  /** Reducción proporcional de la producción ofensiva del equipo si falta (0-0.25). */
  impactAttack: number;
  /** Aumento proporcional de goles concedidos si falta (0-0.25). */
  impactDefence: number;
  impactText: string;
  marketsAffected: string[];
  source: SourceRef;
}

export interface Lineup {
  teamId: string;
  status: 'sin_datos' | 'probable' | 'confirmada';
  formation?: string;
  starters: string[];
  /** Detalle del XI: dorsal, posición y casilla en el campo ("fila:columna", fila 1 = portero) si la fuente lo da */
  players?: { name: string; number?: number; pos?: string; grid?: string }[];
  source?: SourceRef;
}

export interface Fixture {
  id: string;
  competition: CompetitionId;
  kickoff: string;
  homeId: string;
  awayId: string;
  venue?: string;
  stage?: string;
  status: 'programado' | 'en_juego' | 'finalizado' | 'aplazado';
  score?: { home: number; away: number };
  /** Córneres del partido terminado (football-data.co.uk; llegan 1-4 días después y solo en las 5 grandes ligas) */
  corners?: { home: number; away: number };
  /** Marcador al descanso y tiros totales del partido terminado: liquidan los mercados de 1.ª parte, «gana alguna parte» y tiros */
  ht?: { home: number; away: number };
  shots?: { home: number; away: number };
  restDaysHome?: number;
  restDaysAway?: number;
  matchesLast21Home?: number;
  matchesLast21Away?: number;
  nextMatchHome?: string;
  nextMatchAway?: string;
  referee?: { name: string; yellowPerGame?: number; source?: SourceRef };
  updates: { inicial?: string; previa?: string; alineaciones?: string };
  lineups?: { home: Lineup; away: Lineup };
  /** Última consulta de alineaciones a la API y si ya estaban publicadas */
  lineupCheck?: { at: string; found: boolean };
  sources: SourceRef[];
}

export interface OddsQuote {
  fixtureId: string;
  selectionId: string;
  price: number;
  bookmaker: string;
  fetchedAt: string;
  openingPrice?: number;
  openingAt?: string;
  verification: Verification;
  /** false = cuota de otra casa (comparación). Sin definir o true = cuota de referencia (menor margen). */
  reference?: boolean;
}

export interface DataWarning {
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface Dataset {
  mode: 'demo' | 'live';
  generatedAt: string;
  teams: Record<string, Team>;
  fixtures: Fixture[];
  players: Player[];
  availability: Availability[];
  odds: OddsQuote[];
  /** Cuotas de jugadores cargadas bajo demanda (coste por partido, créditos restantes, partidos cargados) */
  propsMeta?: { costPerFixture: number; remaining?: number; loaded: Record<string, string>; competitions: string[] };
  sources: SourceRef[];
  warnings: DataWarning[];
  /** Qué tipos de dato están realmente cubiertos por las fuentes conectadas */
  coverage: Coverage;
  /** Versión incremental de la instantánea en el servidor (modo en vivo) */
  version?: number;
  /** Informe de la actualización que generó esta instantánea */
  refresh?: RefreshReport;
  /** Cartera diaria: días ya elegidos (y motivos de los huecos sin apuesta) */
  dailyLog?: Record<string, DailyDay>;
  /** Elo propio: calibración (goles de diferencia por punto Elo) y alcance del cálculo */
  elo?: { goalsPerElo: number; matches: number; teams: number; updatedAt: string };
}

// ---------- Actualización ----------
export type RefreshSource = 'partidos' | 'clasificaciones' | 'lesiones' | 'alineaciones' | 'cuotas';
export const REFRESH_SOURCES: RefreshSource[] = ['partidos', 'clasificaciones', 'lesiones', 'alineaciones', 'cuotas'];
export type RefreshTrigger = 'inicio' | 'manual' | 'automatica' | 'previa' | 'alineaciones';

export interface ChangeEvent {
  id: string;
  at: string;
  type: 'cuota' | 'lesion' | 'alineacion' | 'horario' | 'valor' | 'resultado';
  severity: 'info' | 'importante';
  fixtureId?: string;
  fixtureLabel?: string;
  text: string;
}

export interface RefreshReport {
  trigger: RefreshTrigger;
  at: string;
  durationMs: number;
  forced: RefreshSource[];
  /** Peticiones reales (no caché) por proveedor */
  requests: Record<string, number>;
  errors: number;
  changes: ChangeEvent[];
  recorded: number;
  settled: number;
  notes: string[];
}

export interface Coverage {
  fixtures: boolean;
  standings: boolean;
  results: boolean;
  xg: boolean;
  advancedStats: boolean;
  injuries: boolean;
  lineups: boolean;
  playerStats: boolean;
  tactics: boolean;
  odds: boolean;
  referees: boolean;
}

// ---------- Histórico ----------
export type BetResult = 'pendiente' | 'ganada' | 'perdida' | 'nula';

export interface HistoryLeg {
  fixtureId: string;
  fixtureLabel: string;
  kickoff: string;
  competition: CompetitionId;
  selectionId: string;
  group: string;
  marketLabel: string;
  selectionLabel: string;
  odds: number;
  /** Casa cuya cuota se registró */
  bookmaker?: string;
  /** Cuota APROXIMADA: la casa no la publica en nuestras fuentes; se calcula con la probabilidad estimada y su margen habitual */
  estOdds?: boolean;
  estimatedProb: number;
  modelProb: number;
  fairProb?: number;
  ev: number;
  confidence: string;
  result?: BetResult;
  closingOdds?: number;
  /** Marcador final del partido de la pata (se guarda al liquidarla) */
  score?: string;
}

export interface HistoryEntry {
  id: string;
  key: string;
  createdAt: string;
  phase: 'inicial' | 'previa' | 'alineaciones';
  kind: 'simple' | 'combinada';
  status: 'recomendada' | 'descartada';
  discardReason?: string;
  comboType?: string;
  comboMode?: 'probabilidad' | 'valor';
  legs: HistoryLeg[];
  totalOdds: number;
  jointProb: number;
  stake: number;
  demo: boolean;
  result: BetResult;
  closingOdds?: number;
  settledAt?: string;
  settledBy?: 'auto' | 'manual';
  /** Cuota cobrada si alguna pata de la combinada fue nula (se paga sin ella) */
  settledOdds?: number;
  /** Apuesta de la cartera diaria: día (aaaa-mm-dd), hueco ('simple' o tipo de combinada) y por qué se eligió */
  daily?: { day: string; slot: string; note?: string };
}

/** Registro de la cartera diaria: cuándo se eligieron las apuestas de cada día y qué huecos quedaron vacíos. */
export interface DailyDay {
  lockedAt: string;
  picks: number;
  missing: Record<string, string>;
}

// ---------- NBA ----------
export interface NbaTeam { id: string; name: string; city: string; abbr: string; conference: string; division: string }
export interface NbaGame {
  id: string;
  date: string;
  datetime: string;
  status: 'programado' | 'en_juego' | 'finalizado';
  homeId: string;
  awayId: string;
  homeScore?: number;
  awayScore?: number;
  postseason: boolean;
}
export interface NbaDataset {
  generatedAt: string;
  season: number;
  teams: Record<string, NbaTeam>;
  games: NbaGame[];
  /** Cuotas de referencia (casa de menor margen) con fixtureId = id del partido NBA */
  odds: OddsQuote[];
  sources: SourceRef[];
  warnings: DataWarning[];
  /** Jugadores con su registro partido a partido de la temporada (nba.com) */
  players?: Record<string, NbaPlayer>;
  /** Cuotas de jugadores (puntos, rebotes, asistencias, triples), cargadas bajo demanda por partido */
  props?: OddsQuote[];
  propsMeta?: { costPerGame: number; remaining?: number; loaded: Record<string, string> };
}
/** Registro compacto jugador-partido: [fecha, id equipo rival, en casa 1/0, minutos, puntos, rebotes, asistencias, triples] */
export type NbaLog = [string, string, number, number, number, number, number, number];
export interface NbaPlayer { id: string; name: string; teamId: string; logs: NbaLog[] }

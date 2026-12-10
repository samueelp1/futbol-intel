// Datos de la página pública (public.json): solo lo que necesita quien la visita, ya calculado en GitHub.
// Nada de claves, registros técnicos ni datos en bruto de las fuentes.

export type Outcome = 'H' | 'D' | 'A';
export type Form = 'V' | 'E' | 'D';
export type Result = 'pendiente' | 'ganada' | 'perdida' | 'nula';
/** Nivel de una apuesta del día: normal (pasa todos los filtros), sensata (favoritos razonables) o forzada (se apuesta siempre). */
export type Tier = 'normal' | 'sensata' | 'forzada';

export interface PubTeam {
  name: string;
  short: string;
  crest?: string;
  rank?: number;
  form: Form[];
}

export interface PubAbsence { name: string; status: 'baja' | 'duda'; why: string }

export interface PubMatch {
  id: string;
  comp: string;
  compName: string;
  compColor: string;
  kickoff: string;
  status: 'programado' | 'en_juego' | 'finalizado' | 'aplazado';
  score?: { home: number; away: number };
  home: PubTeam;
  away: PubTeam;
  /** Probabilidades estimadas (modelo + mercado), 0-1 */
  probs?: Record<Outcome, number>;
  /** Cuotas orientativas 1X2 por casa (sin enlaces) */
  books: { name: string; H?: number; D?: number; A?: number }[];
  goals?: { xgHome: number; xgAway: number; over25?: number; btts?: number };
  /** Lectura del partido en una frase y motivos sencillos */
  read: { favorite?: Outcome; text: string; reasons: string[] };
  /** Apuesta con valor detectada (si la hay) */
  value?: { label: string; market: string; odds: number; prob: number };
  absences: { home: PubAbsence[]; away: PubAbsence[] };
  lineups?: { home?: PubLineup; away?: PubLineup };
}
export interface PubLineup { formation?: string; confirmed: boolean; players: string[] }

export interface PubLeg {
  match: string;
  comp: string;
  kickoff: string;
  market: string;
  pick: string;
  odds: number;
  prob: number;
  result?: Result;
  score?: string;
  /** Cuota aproximada (calculada por nosotros: la casa no la publica en nuestras fuentes) */
  est?: boolean;
}

export interface PubBet {
  day: string;
  slot: string;
  /** ¿Cuenta en el balance del seguimiento? (solo la simple y las combinadas ≈2 y ≈5) */
  counts?: boolean;
  title: string;
  kind: 'simple' | 'combinada';
  tier: Tier;
  stake: number;
  odds: number;
  prob: number;
  result: Result;
  profit: number;
  why?: string;
  legs: PubLeg[];
}

export interface PublicData {
  generatedAt: string;
  today: string;
  /** Hora local a partir de la cual se eligen las apuestas del día */
  pickHour: number;
  /** Día en que empezó (o se reinició) el seguimiento */
  trackingSince?: string;
  stakes: { simple: number; combo: number };
  matches: PubMatch[];
  /** Todas las apuestas de la cartera diaria (las de hoy incluidas), de la más reciente a la más antigua */
  bets: PubBet[];
  /** Huecos de hoy sin apuesta y por qué */
  missingToday: { title: string; why: string }[];
}

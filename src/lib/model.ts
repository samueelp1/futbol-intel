// Modelo predictivo: valoración de equipos (xG + regresión), Poisson con corrección Dixon-Coles,
// simulación Monte Carlo con incertidumbre de parámetros y derivación de todos los mercados.
import { COMPETITIONS, COMPETITION_IDS, type Availability, type CompetitionId, type Dataset, type Fixture, type MatchRecord, type Player, type Team } from '../types';
import { matchesPlayer } from './names';
import { DEFAULT_GOALS_PER_ELO, ELO_HFA, eloLambdas } from './elo';
import {
  clamp, decayedMean, hashString, linearRegression, mean, mulberry32, negBinCdf, negBinPmf, overProb,
  poissonCdf, poissonPmf, sampleGamma, samplePoisson, type Regression,
} from './stats';

export type MarketGroup = 'resultado' | 'goles' | 'corneres' | 'tiros' | 'tarjetas' | 'jugadores';

export interface MarketSelection {
  id: string;
  family: string;
  exhaustive: boolean;
  group: MarketGroup;
  market: string;
  label: string;
  prob: number;
  playerId?: string;
  /** El mercado depende de la titularidad de un jugador */
  lineupDependent?: boolean;
  /** Información insuficiente detectada al calcular (p. ej. titularidad desconocida) */
  dataGaps: string[];
  /** Explicación de cómo se obtiene la probabilidad */
  basis: string;
  /** Probabilidad del modelo antes de corregir su sesgo sistemático frente al mercado */
  rawProb?: number;
  biasAdj?: number;
}

export interface TeamRating {
  teamId: string;
  n: number;
  usesXg: boolean;
  attack: number;
  defence: number;
  attackIdx: number;
  defenceIdx: number;
  goalsFor: number;
  goalsAgainst: number;
  xgFor?: number;
  xgAgainst?: number;
  finishingDelta?: number;
  shots?: number;
  shotsAgainst?: number;
  sot?: number;
  sotAgainst?: number;
  bigChances?: number;
  possession?: number;
  cornersFor?: number;
  cornersAgainst?: number;
  fouls?: number;
  yellow?: number;
  bttsRate: number;
  over25Rate: number;
  cleanSheetRate: number;
  form5: FormSummary;
  form10: FormSummary;
  homeSplit: FormSummary;
  awaySplit: FormSummary;
  streak: string;
  avgOpponentRank?: number;
}

export interface FormSummary {
  n: number;
  w: number;
  d: number;
  l: number;
  pts: number;
  gf: number;
  ga: number;
  xg?: number;
  xga?: number;
  seq: ('W' | 'D' | 'L')[];
}

export interface Adjustment {
  side: 'home' | 'away';
  target: 'ataque' | 'defensa';
  factor: number;
  reason: string;
}

export interface MonteCarloResult {
  sims: number;
  pH: number;
  pD: number;
  pA: number;
  over25: number;
  btts: number;
  meanGoals: number;
  totalDist: number[];
  goals90: [number, number];
  topScores: { score: string; p: number }[];
}

export interface MatchModel {
  fixture: Fixture;
  home: TeamRating;
  away: TeamRating;
  baseLambdaH: number;
  baseLambdaA: number;
  lambdaH: number;
  lambdaA: number;
  adjustments: Adjustment[];
  matrix: number[][];
  probs: { H: number; D: number; A: number };
  mc: MonteCarloResult;
  corners?: { muH: number; muA: number };
  shots?: { muH: number; muA: number };
  cards?: { muH: number; muA: number; refFactor: number };
  fouls?: { mu: number };
  selections: MarketSelection[];
  usesXg: boolean;
  sampleSize: number;
  notes: string[];
}

const MAXG = 10;
const DC_RHO = -0.05;
/** Supuesto: fuerza relativa de liga para cruces europeos (aplica solo en UCL/UEL). */
export const LEAGUE_STRENGTH: Record<CompetitionId, number> = { PL: 1.0, PD: 0.97, BL1: 0.94, SA: 0.95, FL1: 0.9, CL: 1, EL: 1, CDR: 1, NOR: 0.72, PPL: 0.86, DED: 0.85, TSL: 0.82 };
export const AVAIL_WEIGHT: Record<Availability['status'], number> = {
  no_disponible: 1, confirmado: 1, muy_probable: 0.85, duda: 0.5, no_verificado: 0.25,
};

// ---------------- Regresión goles ~ xG (calibrada con todo el dataset) ----------------
export function goalsXgRegression(ds: Dataset): Regression {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const t of Object.values(ds.teams))
    for (const r of t.recent) if (r.xg !== undefined) { xs.push(r.xg); ys.push(r.gf); }
  const reg = linearRegression(xs, ys);
  // Protección: si la muestra es pequeña, se usa la identidad (goles ≈ xG)
  if (reg.n < 30) return { slope: 1, intercept: 0, r2: reg.r2, n: reg.n };
  return reg;
}

function summarize(recs: MatchRecord[]): FormSummary {
  const s: FormSummary = { n: recs.length, w: 0, d: 0, l: 0, pts: 0, gf: 0, ga: 0, seq: [] };
  // xG total solo con los partidos que lo tienen (p. ej. liga sí, Champions no); se muestra si son al menos la mitad
  let xg = 0, xga = 0, withXg = 0;
  for (const r of recs) {
    const res = r.gf > r.ga ? 'W' : r.gf === r.ga ? 'D' : 'L';
    s.seq.push(res);
    if (res === 'W') { s.w++; s.pts += 3; } else if (res === 'D') { s.d++; s.pts += 1; } else s.l++;
    s.gf += r.gf; s.ga += r.ga;
    if (r.xg !== undefined && r.xga !== undefined) { xg += r.xg; xga += r.xga; withXg++; }
  }
  if (withXg && withXg >= recs.length / 2) { s.xg = xg; s.xga = xga; }
  return s;
}

const avgOf = (recs: MatchRecord[], f: (r: MatchRecord) => number | undefined): number | undefined => {
  const vals = recs.map(f).filter((v): v is number => v !== undefined);
  return vals.length >= Math.min(3, recs.length) && vals.length > 0 ? decayedMean(vals, 0.92) : undefined;
};

/**
 * Media real de goles por partido de cada competición en la temporada (de la clasificación para las ligas,
 * de los partidos jugados para Europa). Si no hay muestra suficiente se usa el valor de referencia.
 */
export function leagueAverages(ds: Dataset): Partial<Record<CompetitionId, number>> {
  const out: Partial<Record<CompetitionId, number>> = {};
  const teams = Object.values(ds.teams);
  for (const c of COMPETITION_IDS) {
    if (!COMPETITIONS[c].europe) {
      const ts = teams.filter((t) => t.leagueId === c && t.season && t.season.played >= 5);
      const gf = ts.reduce((a, t) => a + t.season!.gf, 0), pl = ts.reduce((a, t) => a + t.season!.played, 0);
      if (ts.length >= 10 && pl > 0) out[c] = (2 * gf) / pl;
    } else {
      const recs = teams.flatMap((t) => t.recent.filter((r) => r.competition === c));
      if (recs.length >= 40) out[c] = (2 * recs.reduce((a, r) => a + r.gf, 0)) / recs.length;
    }
  }
  return out;
}

/** Peso de un partido reciente según su contexto: los europeos cuentan la mitad para valorar la forma liguera. */
const EURO_WEIGHT_IN_LEAGUE = 0.5;

/** Partidos «de liga media» que se suman a la muestra de cada equipo (calibrado con 2023-2026). */
const CORNER_PRIOR = 13, SHOT_PRIOR = 4;
const shrinkTo = (mean: number | undefined, k: number) => (v: number, n: number) => (mean === undefined ? v : (v * n + mean * k) / (n + k));
const meanCache = new WeakMap<Dataset, Map<string, number | undefined>>();
/** Media por equipo y partido de una estadística en la competición (undefined si hay menos de 40 registros). */
function leagueMean(ds: Dataset, c: CompetitionId, key: 'corners' | 'shots'): number | undefined {
  const m = meanCache.get(ds) ?? new Map<string, number | undefined>();
  meanCache.set(ds, m);
  const k = `${c}|${key}`;
  if (!m.has(k)) {
    const v = Object.values(ds.teams).flatMap((t) => t.recent.filter((r) => r.competition === c && r[key] !== undefined).map((r) => r[key] as number));
    m.set(k, v.length >= 40 ? v.reduce((a, b) => a + b, 0) / v.length : undefined);
  }
  return m.get(k);
}

export function rateTeam(team: Team, reg: Regression, avgGoals?: number): TeamRating {
  const comp = COMPETITIONS[team.leagueId];
  const N = team.leagueSize ?? 20;
  const recs = team.recent.slice(0, 10);
  const n = recs.length;
  // Se usa xG si al menos 5 de los partidos recientes (y el 60 %) lo tienen; en los que no, se usan los goles
  const xgRecs = recs.filter((r) => r.xg !== undefined && r.xga !== undefined);
  const usesXg = xgRecs.length >= Math.max(5, 0.6 * n);
  const hf = comp.homeFactor;
  const teamAvg = (avgGoals ?? comp.avgGoals) / 2;
  const att: number[] = [];
  const def: number[] = [];
  const w: number[] = [];
  for (const r of recs) {
    w.push(!comp.europe && COMPETITIONS[r.competition]?.europe ? EURO_WEIGHT_IN_LEAGUE : 1);
    // Calidad del rival: marcar ante un rival de arriba vale más (±15 %)
    const q = r.opponentRank ? 1 + 0.3 * ((N + 1) / 2 - r.opponentRank) / N : 1;
    const venue = r.home ? hf : 2 - hf;
    const venueDef = r.home ? 2 - hf : hf;
    const hasX = usesXg && r.xg !== undefined && r.xga !== undefined;
    const a = hasX ? 0.7 * (reg.intercept + reg.slope * (r.xg as number)) + 0.3 * r.gf : r.gf;
    const d = hasX ? 0.7 * (reg.intercept + reg.slope * (r.xga as number)) + 0.3 * r.ga : r.ga;
    att.push((a * q) / venue);
    def.push(d / q / venueDef);
  }
  // Media ponderada con decaimiento (más reciente pesa más) y peso por contexto del partido
  let ws = 0, sa = 0, sd = 0, dec = 1;
  for (let i = 0; i < att.length; i++) { const wi = w[i] * dec; sa += att[i] * wi; sd += def[i] * wi; ws += wi; dec *= 0.88; }
  const recentAtt = ws ? sa / ws : teamAvg;
  const recentDef = ws ? sd / ws : teamAvg;
  const nEff = w.reduce((a, b) => a + b, 0);
  // Base (prior): totales de liga de la temporada si existen, contraídos hacia la media (4 partidos virtuales);
  // si no, la media de la liga. La forma reciente ajusta sobre esa base.
  const s = team.season;
  const seasonOk = !!s && s.played >= 5;
  const priorAtt = seasonOk ? (s!.gf + 4 * teamAvg) / (s!.played + 4) : teamAvg;
  const priorDef = seasonOk ? (s!.ga + 4 * teamAvg) / (s!.played + 4) : teamAvg;
  // Peso de la base: equivalente a 4 partidos sin temporada; con temporada, la mitad de los partidos jugados (máx. 10)
  const k = seasonOk ? Math.min(10, Math.max(4, s!.played / 2)) : 4;
  const attack = (nEff * recentAtt + k * priorAtt) / (nEff + k);
  const defence = (nEff * recentDef + k * priorDef) / (nEff + k);
  const f10 = summarize(recs);
  const xgFor = usesXg ? mean(xgRecs.map((r) => r.xg as number)) : undefined;
  const xgAgainst = usesXg ? mean(xgRecs.map((r) => r.xga as number)) : undefined;
  let streak = '';
  if (recs.length) {
    const first = f10.seq[0];
    let c = 0;
    for (const s of f10.seq) { if (s === first) c++; else break; }
    streak = `${c} ${first === 'W' ? 'victoria' : first === 'D' ? 'empate' : 'derrota'}${c > 1 ? (first === 'D' ? 's' : 's') : ''} seguida${c > 1 ? 's' : ''}`;
  }
  const ranks = recs.map((r) => r.opponentRank).filter((x): x is number => x !== undefined);
  return {
    teamId: team.id, n, usesXg, attack, defence,
    attackIdx: attack / teamAvg, defenceIdx: defence / teamAvg,
    goalsFor: n ? f10.gf / n : 0, goalsAgainst: n ? f10.ga / n : 0,
    xgFor, xgAgainst,
    finishingDelta: usesXg ? mean(xgRecs.map((r) => r.gf - (r.xg as number))) : undefined,
    shots: avgOf(recs, (r) => r.shots), shotsAgainst: avgOf(recs, (r) => r.shotsAgainst), sot: avgOf(recs, (r) => r.sot), sotAgainst: avgOf(recs, (r) => r.sotAgainst),
    bigChances: avgOf(recs, (r) => r.bigChances), possession: avgOf(recs, (r) => r.possession),
    cornersFor: avgOf(recs, (r) => r.corners), cornersAgainst: avgOf(recs, (r) => r.cornersAgainst),
    fouls: avgOf(recs, (r) => r.fouls), yellow: avgOf(recs, (r) => r.yellow),
    bttsRate: n ? recs.filter((r) => r.gf > 0 && r.ga > 0).length / n : 0,
    over25Rate: n ? recs.filter((r) => r.gf + r.ga > 2).length / n : 0,
    cleanSheetRate: n ? recs.filter((r) => r.ga === 0).length / n : 0,
    form5: summarize(recs.slice(0, 5)), form10: f10,
    homeSplit: summarize(recs.filter((r) => r.home)), awaySplit: summarize(recs.filter((r) => !r.home)),
    streak,
    avgOpponentRank: ranks.length ? mean(ranks) : undefined,
  };
}

function scoreMatrix(lh: number, la: number): number[][] {
  const m: number[][] = [];
  let total = 0;
  for (let i = 0; i <= MAXG; i++) {
    m.push([]);
    for (let j = 0; j <= MAXG; j++) {
      let p = poissonPmf(i, lh) * poissonPmf(j, la);
      // Corrección Dixon-Coles para marcadores bajos
      if (i === 0 && j === 0) p *= 1 - lh * la * DC_RHO;
      else if (i === 0 && j === 1) p *= 1 + lh * DC_RHO;
      else if (i === 1 && j === 0) p *= 1 + la * DC_RHO;
      else if (i === 1 && j === 1) p *= 1 - DC_RHO;
      m[i].push(Math.max(0, p));
      total += Math.max(0, p);
    }
  }
  return m.map((row) => row.map((p) => p / total));
}

const sumMatrix = (m: number[][], pred: (i: number, j: number) => boolean) => {
  let s = 0;
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) if (pred(i, j)) s += m[i][j];
  return s;
};

export function monteCarlo(lh: number, la: number, sampleN: number, seed: number, sims = 20000): MonteCarloResult {
  const rnd = mulberry32(seed);
  // Incertidumbre de parámetros: λ ~ Gamma con CV decreciente con el tamaño de la muestra
  const cv = 0.08 + 0.35 / Math.sqrt(Math.max(1, sampleN));
  const shape = 1 / (cv * cv);
  let h = 0, d = 0, a = 0, o25 = 0, btts = 0, tg = 0;
  const dist = new Array(12).fill(0);
  const scores = new Map<string, number>();
  const totals: number[] = [];
  for (let s = 0; s < sims; s++) {
    const gh = samplePoisson(sampleGamma(shape, lh / shape, rnd), rnd);
    const ga = samplePoisson(sampleGamma(shape, la / shape, rnd), rnd);
    if (gh > ga) h++; else if (gh === ga) d++; else a++;
    const t = gh + ga;
    if (t > 2) o25++;
    if (gh > 0 && ga > 0) btts++;
    tg += t;
    dist[Math.min(11, t)]++;
    totals.push(t);
    const key = `${gh}-${ga}`;
    scores.set(key, (scores.get(key) ?? 0) + 1);
  }
  totals.sort((x, y) => x - y);
  return {
    sims, pH: h / sims, pD: d / sims, pA: a / sims, over25: o25 / sims, btts: btts / sims, meanGoals: tg / sims,
    totalDist: dist.map((c) => c / sims),
    goals90: [totals[Math.floor(sims * 0.05)], totals[Math.floor(sims * 0.95)]],
    topScores: [...scores.entries()].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([score, c]) => ({ score, p: c / sims })),
  };
}

/** Diferencia de dos binomiales negativas independientes: P(X − Y > line) */
function diffOver(muX: number, muY: number, r: number, line: number): number {
  let p = 0;
  for (let x = 0; x <= 30; x++) {
    const px = negBinPmf(x, muX, r);
    for (let y = 0; y <= 30; y++) if (x - y > line) p += px * negBinPmf(y, muY, r);
  }
  return p;
}

// Priores por 90' (para contraer muestras pequeñas de jugadores)
const PRIOR90: Record<string, Record<Player['position'], number>> = {
  xg: { FW: 0.33, MF: 0.12, DF: 0.05, GK: 0 },
  shots: { FW: 2.5, MF: 1.2, DF: 0.6, GK: 0 },
  sot: { FW: 0.95, MF: 0.4, DF: 0.18, GK: 0 },
  xa: { FW: 0.12, MF: 0.15, DF: 0.06, GK: 0.01 },
  yellow: { FW: 0.1, MF: 0.17, DF: 0.19, GK: 0.05 },
  tackles: { FW: 0.7, MF: 1.8, DF: 2.0, GK: 0 },
  fouls: { FW: 1.2, MF: 1.3, DF: 1.15, GK: 0.05 },
};
const PRIOR_MIN = 450;
function rate90(stat: number | undefined, minutes: number, kind: string, pos: Player['position']): number {
  const prior = PRIOR90[kind][pos];
  const s = stat ?? (prior * minutes) / 90;
  return (s + (prior * PRIOR_MIN) / 90) / ((minutes + PRIOR_MIN) / 90);
}

export function expectedMinutes(p: Player): { minutes: number; known: boolean } {
  const ifStart = p.minutesIfStart ?? 80;
  if (p.startProb !== undefined) return { minutes: p.startProb * ifStart + (1 - p.startProb) * 12, known: true };
  const ratio = p.apps ? (p.starts ?? p.apps * 0.7) / p.apps : 0.5;
  return { minutes: ratio * ifStart + (1 - ratio) * 12, known: false };
}

/**
 * Minutos esperados SI el jugador juega. Las apuestas de jugador (goleador, tiros, tarjeta) se anulan
 * habitualmente si no participa, así que su probabilidad se calcula condicionada a que juegue.
 * Suplente: sale en ~45 % de los partidos que no es titular, ~20 minutos.
 */
export function minutesIfPlays(p: Player): { minutes: number; pPlay: number } {
  const ifStart = p.minutesIfStart ?? 80;
  const sp = p.startProb ?? (p.apps ? (p.starts ?? p.apps * 0.7) / p.apps : 0.5);
  const pPlay = sp + (1 - sp) * 0.45;
  return { minutes: pPlay > 0 ? (sp * ifStart + (1 - sp) * 0.45 * 20) / pPlay : 20, pPlay };
}

/** Una ausencia corresponde a un jugador solo si es del mismo equipo (evita cruces por nombres repetidos). */
export const isSamePlayer = (a: Availability, p: Player) => a.teamId === p.teamId && (a.playerId === p.id || (!a.playerId && matchesPlayer(a.playerName, p)));

export function playerUnavailable(p: Player, avail: Availability[]): Availability | undefined {
  return avail.find((a) => isSamePlayer(a, p) && a.type !== 'recuperado' && AVAIL_WEIGHT[a.status] >= 0.85);
}

export function buildMatchModel(fx: Fixture, ds: Dataset, reg: Regression, avgs: Partial<Record<CompetitionId, number>> = {}): MatchModel | null {
  const ht = ds.teams[fx.homeId];
  const at = ds.teams[fx.awayId];
  if (!ht || !at) return null;
  const comp = COMPETITIONS[fx.competition];
  const home = rateTeam(ht, reg, avgs[ht.leagueId]);
  const away = rateTeam(at, reg, avgs[at.leagueId]);
  // Elo propio: asentado (≥ 10 partidos procesados) en los dos equipos para poder usarlo
  const eloOk = !!ht.elo && !ht.elo.provisional && !!at.elo && !at.elo.provisional;
  const dr = eloOk ? ht.elo!.rating - at.elo!.rating + ELO_HFA : undefined;
  const gpe = ds.elo?.goalsPerElo ?? DEFAULT_GOALS_PER_ELO;
  // Sin partidos recientes de algún equipo: solo con Elo asentado de los dos; si no, solo se muestra el mercado
  const eloOnly = home.n < 3 || away.n < 3;
  if (eloOnly && dr === undefined) return null;
  const notes: string[] = [];
  const teamAvg = (avgs[fx.competition] ?? comp.avgGoals) / 2;
  const hf = comp.homeFactor;
  let sH = 1, sA = 1;
  if (comp.europe) {
    sH = LEAGUE_STRENGTH[ht.leagueId] / LEAGUE_STRENGTH[at.leagueId];
    sA = 1 / sH;
    notes.push(`Cruce europeo: ajuste por fuerza relativa de liga (${ht.leagueId} ${LEAGUE_STRENGTH[ht.leagueId]} vs ${at.leagueId} ${LEAGUE_STRENGTH[at.leagueId]}). Supuesto, no dato.`);
  }
  // λ base = media × ataque relativo × defensa relativa del rival × factor campo
  // Elevado a 0,8: las diferencias entre equipos se quedan algo más cerca de la media (mejor pronóstico en 4.533 partidos)
  let baseLambdaH = teamAvg * Math.pow(home.attackIdx * away.defenceIdx, 0.8) * hf * Math.sqrt(sH);
  let baseLambdaA = teamAvg * Math.pow(away.attackIdx * home.defenceIdx, 0.8) * (2 - hf) * Math.sqrt(sA);
  const eloTxt = eloOk ? `Elo propio ${ht.short} ${ht.elo!.rating} / ${at.short} ${at.elo!.rating} (${Math.round(1 / gpe)} puntos ≈ 1 gol)` : '';
  if (eloOnly) {
    // Sin forma reciente: goles totales de la competición y diferencia según el Elo
    const e = eloLambdas(dr!, 2 * teamAvg, gpe);
    baseLambdaH = e.h; baseLambdaA = e.a;
    notes.length = 0;
    notes.push(`Sin forma reciente de ${home.n < 3 ? ht.name : at.name} en nuestras fuentes: modelo solo con el ${eloTxt}. Menos fiable que el modelo completo.`);
  } else if (dr !== undefined) {
    // Con forma: el Elo corrige la diferencia entre los equipos (más peso en cruces europeos, donde compara ligas)
    const w = comp.europe ? 0.5 : 0.25;
    const e = eloLambdas(dr, baseLambdaH + baseLambdaA, gpe);
    baseLambdaH = Math.pow(baseLambdaH, 1 - w) * Math.pow(e.h, w);
    baseLambdaA = Math.pow(baseLambdaA, 1 - w) * Math.pow(e.a, w);
    notes.push(`${eloTxt}: pesa un ${Math.round(w * 100)} % en los goles esperados.`);
  }
  const adjustments: Adjustment[] = [];
  const fx2 = ds.availability.filter((a) => a.teamId === fx.homeId || a.teamId === fx.awayId);

  // 1) Bajas: reducen el ataque propio y empeoran la defensa propia (sube el λ rival)
  for (const a of fx2) {
    if (a.type === 'recuperado') continue;
    const w = AVAIL_WEIGHT[a.status] * (a.type === 'rotacion' ? 0.5 : 1);
    const side = a.teamId === fx.homeId ? 'home' : 'away';
    if (a.impactAttack > 0) adjustments.push({ side, target: 'ataque', factor: 1 - a.impactAttack * w, reason: `${a.playerName} (${labelStatus(a.status)})` });
    if (a.impactDefence > 0) adjustments.push({ side, target: 'defensa', factor: 1 + a.impactDefence * w, reason: `${a.playerName} (${labelStatus(a.status)})` });
  }
  // 2) Alineación confirmada: si falta un jugador con >15 % del xG del equipo, se ajusta
  for (const side of ['home', 'away'] as const) {
    const lu = fx.lineups?.[side];
    if (lu?.status !== 'confirmada') continue;
    const tid = side === 'home' ? fx.homeId : fx.awayId;
    const squad = ds.players.filter((p) => p.teamId === tid);
    const teamXg = squad.reduce((s, p) => s + (p.xg ?? p.goals), 0) || 1;
    for (const p of squad) {
      const share = (p.xg ?? p.goals) / teamXg;
      if (share > 0.15 && !lu.starters.some((s) => s === p.id || matchesPlayer(s, p)) && !fx2.some((a) => isSamePlayer(a, p)))
        adjustments.push({ side, target: 'ataque', factor: 1 - share * 0.6, reason: `${p.name} no figura en el XI confirmado` });
    }
  }
  // 3) Descanso y carga de partidos
  const rest = (mine?: number, theirs?: number) => mine !== undefined && theirs !== undefined && mine <= 3 && theirs >= 5;
  if (rest(fx.restDaysHome, fx.restDaysAway)) adjustments.push({ side: 'home', target: 'ataque', factor: 0.96, reason: `Menos descanso (${fx.restDaysHome} d vs ${fx.restDaysAway} d)` });
  if (rest(fx.restDaysAway, fx.restDaysHome)) adjustments.push({ side: 'away', target: 'ataque', factor: 0.96, reason: `Menos descanso (${fx.restDaysAway} d vs ${fx.restDaysHome} d)` });
  if ((fx.matchesLast21Home ?? 0) >= 6) adjustments.push({ side: 'home', target: 'defensa', factor: 1.03, reason: `Carga: ${fx.matchesLast21Home} partidos en 21 días` });
  if ((fx.matchesLast21Away ?? 0) >= 6) adjustments.push({ side: 'away', target: 'defensa', factor: 1.03, reason: `Carga: ${fx.matchesLast21Away} partidos en 21 días` });
  if (ht.coachChangeRecent) notes.push(`${ht.name}: cambio de entrenador reciente. La muestra anterior es menos representativa.`);
  if (at.coachChangeRecent) notes.push(`${at.name}: cambio de entrenador reciente. La muestra anterior es menos representativa.`);

  const prod = (side: 'home' | 'away', target: 'ataque' | 'defensa') =>
    clamp(adjustments.filter((x) => x.side === side && x.target === target).reduce((p, x) => p * x.factor, 1), 0.6, 1.4);
  const lambdaH = clamp(baseLambdaH * prod('home', 'ataque') * prod('away', 'defensa'), 0.15, 4.5);
  const lambdaA = clamp(baseLambdaA * prod('away', 'ataque') * prod('home', 'defensa'), 0.15, 4.5);

  const matrix = scoreMatrix(lambdaH, lambdaA);
  const pH = sumMatrix(matrix, (i, j) => i > j);
  const pD = sumMatrix(matrix, (i, j) => i === j);
  const pA = sumMatrix(matrix, (i, j) => i < j);
  // Solo Elo: incertidumbre como la de una muestra pequeña
  const sampleSize = eloOnly ? 4 : Math.min(home.n, away.n);
  const mc = monteCarlo(lambdaH, lambdaA, sampleSize, hashString(fx.id));
  const usesXg = home.usesXg && away.usesXg;
  if (!usesXg) notes.push('xG no disponible en las fuentes conectadas: el modelo usa goles reales (más ruido, menor confianza).');

  const sel: MarketSelection[] = [];
  const hN = ht.short, aN = at.short;
  const add = (s: Omit<MarketSelection, 'dataGaps'> & { dataGaps?: string[] }) => sel.push({ dataGaps: [], ...s });
  const poissonBasis = `Poisson bivariante (Dixon-Coles) con λ ${hN} ${lambdaH.toFixed(2)} / ${aN} ${lambdaA.toFixed(2)}`;

  // ---------- Resultado ----------
  add({ id: '1X2:H', family: '1X2', exhaustive: true, group: 'resultado', market: '1X2', label: `Gana ${hN}`, prob: pH, basis: poissonBasis });
  add({ id: '1X2:D', family: '1X2', exhaustive: true, group: 'resultado', market: '1X2', label: 'Empate', prob: pD, basis: poissonBasis });
  add({ id: '1X2:A', family: '1X2', exhaustive: true, group: 'resultado', market: '1X2', label: `Gana ${aN}`, prob: pA, basis: poissonBasis });
  add({ id: 'DC:1X', family: 'DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad', label: `${hN} o empate (1X)`, prob: pH + pD, basis: poissonBasis });
  add({ id: 'DC:12', family: 'DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad', label: 'Cualquiera gana (12)', prob: pH + pA, basis: poissonBasis });
  add({ id: 'DC:X2', family: 'DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad', label: `Empate o ${aN} (X2)`, prob: pD + pA, basis: poissonBasis });
  add({ id: 'DNB:H', family: 'DNB', exhaustive: true, group: 'resultado', market: 'Draw No Bet', label: `${hN} (empate devuelve)`, prob: pH / (pH + pA), basis: `${poissonBasis}; P(gana)/(1−P(empate))` });
  add({ id: 'DNB:A', family: 'DNB', exhaustive: true, group: 'resultado', market: 'Draw No Bet', label: `${aN} (empate devuelve)`, prob: pA / (pH + pA), basis: `${poissonBasis}; P(gana)/(1−P(empate))` });
  for (const L of [-1.5, -0.5, 0.5, 1.5]) {
    const pHome = sumMatrix(matrix, (i, j) => i - j + L > 0);
    const ah = (n: string, l: number) => (l === -1.5 ? `${n} gana por 2 goles o más (−1,5)` : l === 1.5 ? `${n} no pierde por 2 o más (+1,5)` : `${n} ${l > 0 ? '+' : ''}${l}`);
    const mk = `Hándicap ${hN} ${L > 0 ? '+' : ''}${L}`;
    add({ id: `AH:${L}:H`, family: `AH:${L}`, exhaustive: true, group: 'resultado', market: mk, label: ah(hN, L), prob: pHome, basis: poissonBasis });
    add({ id: `AH:${L}:A`, family: `AH:${L}`, exhaustive: true, group: 'resultado', market: mk, label: ah(aN, -L), prob: 1 - pHome, basis: poissonBasis });
  }
  // ---------- Goles ----------
  for (const L of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    const pO = sumMatrix(matrix, (i, j) => i + j > L);
    add({ id: `OU:${L}:O`, family: `OU:${L}`, exhaustive: true, group: 'goles', market: `Goles totales ${L}`, label: `Más de ${L} goles`, prob: pO, basis: poissonBasis });
    add({ id: `OU:${L}:U`, family: `OU:${L}`, exhaustive: true, group: 'goles', market: `Goles totales ${L}`, label: `Menos de ${L} goles`, prob: 1 - pO, basis: poissonBasis });
  }
  const pBtts = sumMatrix(matrix, (i, j) => i > 0 && j > 0);
  add({ id: 'BTTS:Y', family: 'BTTS', exhaustive: true, group: 'goles', market: 'Ambos marcan', label: 'Ambos marcan: Sí', prob: pBtts, basis: poissonBasis });
  add({ id: 'BTTS:N', family: 'BTTS', exhaustive: true, group: 'goles', market: 'Ambos marcan', label: 'Ambos marcan: No', prob: 1 - pBtts, basis: poissonBasis });
  for (const [side, lam, nm] of [['H', lambdaH, hN], ['A', lambdaA, aN]] as const) {
    for (const L of [0.5, 1.5, 2.5]) {
      const pO = 1 - poissonCdf(Math.floor(L), lam);
      add({ id: `TT:${side}:${L}:O`, family: `TT:${side}:${L}`, exhaustive: true, group: 'goles', market: `Goles ${nm} ${L}`, label: `${nm} marca más de ${L} goles`, prob: pO, basis: `Poisson λ=${lam.toFixed(2)}` });
      add({ id: `TT:${side}:${L}:U`, family: `TT:${side}:${L}`, exhaustive: true, group: 'goles', market: `Goles ${nm} ${L}`, label: `${nm} marca menos de ${L} goles`, prob: 1 - pO, basis: `Poisson λ=${lam.toFixed(2)}` });
    }
  }
  const FH = 0.44; // proporción histórica de goles en la 1.ª parte (supuesto)
  const l1 = (lambdaH + lambdaA) * FH;
  const l2 = (lambdaH + lambdaA) * (1 - FH);
  for (const [half, lam, nm] of [['1H', l1, '1.ª parte'], ['2H', l2, '2.ª parte']] as const) {
    for (const L of [0.5, 1.5]) {
      const pO = overProb(L, lam);
      add({ id: `${half}:${L}:O`, family: `${half}:${L}`, exhaustive: true, group: 'goles', market: `Goles ${nm} ${L}`, label: `${nm}: más de ${L}`, prob: pO, basis: `Poisson λ=${lam.toFixed(2)} (44 % de goles antes del descanso, supuesto)` });
      add({ id: `${half}:${L}:U`, family: `${half}:${L}`, exhaustive: true, group: 'goles', market: `Goles ${nm} ${L}`, label: `${nm}: menos de ${L}`, prob: 1 - pO, basis: `Poisson λ=${lam.toFixed(2)}` });
    }
  }

  // ---------- Por partes: resultado de la 1.ª, «gana alguna parte» y equipo que marca en la 1.ª ----------
  // Comprobado con 5.255 partidos de las 5 grandes ligas (2023-2026): desvío ≤ 3 puntos entre lo previsto y lo ocurrido.
  const m1 = scoreMatrix(lambdaH * FH, lambdaA * FH), m2 = scoreMatrix(lambdaH * (1 - FH), lambdaA * (1 - FH));
  const hb = `Poisson por partes: λ 1.ª parte ${(lambdaH * FH).toFixed(2)} / ${(lambdaA * FH).toFixed(2)} (44 % de los goles)`;
  const h1 = { H: sumMatrix(m1, (i, j) => i > j), D: sumMatrix(m1, (i, j) => i === j), A: sumMatrix(m1, (i, j) => i < j) };
  add({ id: 'H1:H', family: 'H1', exhaustive: true, group: 'resultado', market: 'Resultado 1.ª parte', label: `${hN} gana la 1.ª parte`, prob: h1.H, basis: hb });
  add({ id: 'H1:D', family: 'H1', exhaustive: true, group: 'resultado', market: 'Resultado 1.ª parte', label: 'Empate al descanso', prob: h1.D, basis: hb });
  add({ id: 'H1:A', family: 'H1', exhaustive: true, group: 'resultado', market: 'Resultado 1.ª parte', label: `${aN} gana la 1.ª parte`, prob: h1.A, basis: hb });
  add({ id: 'H1DC:1X', family: 'H1DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad 1.ª parte', label: `${hN} gana o empata la 1.ª parte`, prob: h1.H + h1.D, basis: hb });
  add({ id: 'H1DC:12', family: 'H1DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad 1.ª parte', label: 'No hay empate al descanso', prob: h1.H + h1.A, basis: hb });
  add({ id: 'H1DC:X2', family: 'H1DC', exhaustive: false, group: 'resultado', market: 'Doble oportunidad 1.ª parte', label: `${aN} gana o empata la 1.ª parte`, prob: h1.D + h1.A, basis: hb });
  for (const [side, lam, nm, win] of [['H', lambdaH, hN, (i: number, j: number) => i > j], ['A', lambdaA, aN, (i: number, j: number) => j > i]] as const) {
    const pW = 1 - (1 - sumMatrix(m1, win)) * (1 - sumMatrix(m2, win));
    add({ id: `WEH:${side}:Y`, family: `WEH:${side}`, exhaustive: true, group: 'resultado', market: `${nm} gana alguna parte`, label: `${nm} gana alguna de las dos partes`, prob: pW, basis: hb });
    add({ id: `WEH:${side}:N`, family: `WEH:${side}`, exhaustive: true, group: 'resultado', market: `${nm} gana alguna parte`, label: `${nm} no gana ninguna de las dos partes`, prob: 1 - pW, basis: hb });
    const p0 = Math.exp(-lam * FH);
    add({ id: `T1H:${side}:0.5:O`, family: `T1H:${side}:0.5`, exhaustive: true, group: 'goles', market: `Goles ${nm} en la 1.ª parte`, label: `${nm} marca en la 1.ª parte`, prob: 1 - p0, basis: hb });
    add({ id: `T1H:${side}:0.5:U`, family: `T1H:${side}:0.5`, exhaustive: true, group: 'goles', market: `Goles ${nm} en la 1.ª parte`, label: `${nm} no marca en la 1.ª parte`, prob: p0, basis: hb });
  }

  // ---------- Córneres (binomial negativa: sobredispersión) ----------
  let corners: MatchModel['corners'];
  if (home.cornersFor !== undefined && away.cornersAgainst !== undefined && away.cornersFor !== undefined && home.cornersAgainst !== undefined) {
    // Las medias de córneres de un equipo dicen poco del siguiente partido: se acercan mucho a la media de la liga.
    // Medido en 4.101 partidos (2023-2026): sin acercarlas, el modelo exageraba las diferencias más del doble.
    const s = shrinkTo(leagueMean(ds, fx.competition, 'corners'), CORNER_PRIOR);
    const muH = 0.5 * (s(home.cornersFor, home.n) + s(away.cornersAgainst, away.n)) * 1.04;
    const muA = 0.5 * (s(away.cornersFor, away.n) + s(home.cornersAgainst, home.n)) * 0.96;
    corners = { muH, muA };
    const R = 25;
    const muT = muH + muA;
    const base = Math.round(muT);
    const cb = `Binomial negativa, media ${muT.toFixed(1)} (${hN} ${muH.toFixed(1)} / ${aN} ${muA.toFixed(1)})`;
    for (const L of [base - 2.5, base - 1.5, base - 0.5, base + 0.5, base + 1.5]) {
      const pO = 1 - negBinCdf(Math.floor(L), muT, R * 2);
      add({ id: `CRN:${L}:O`, family: `CRN:${L}`, exhaustive: true, group: 'corneres', market: `Córneres totales ${L}`, label: `Más de ${L} córneres`, prob: pO, basis: cb });
      add({ id: `CRN:${L}:U`, family: `CRN:${L}`, exhaustive: true, group: 'corneres', market: `Córneres totales ${L}`, label: `Menos de ${L} córneres`, prob: 1 - pO, basis: cb });
    }
    for (const [side, mu, nm] of [['H', muH, hN], ['A', muA, aN]] as const) {
      const L = Math.round(mu) - 0.5;
      const pO = 1 - negBinCdf(Math.floor(L), mu, R);
      add({ id: `CRT:${side}:${L}:O`, family: `CRT:${side}:${L}`, exhaustive: true, group: 'corneres', market: `Córneres ${nm} ${L}`, label: `${nm} más de ${L} córneres`, prob: pO, basis: cb });
      add({ id: `CRT:${side}:${L}:U`, family: `CRT:${side}:${L}`, exhaustive: true, group: 'corneres', market: `Córneres ${nm} ${L}`, label: `${nm} menos de ${L} córneres`, prob: 1 - pO, basis: cb });
    }
    const hl = -Math.floor(Math.abs(muH - muA)) - 0.5;
    const fav = muH >= muA ? 'H' : 'A';
    const pFav = fav === 'H' ? diffOver(muH, muA, R, -hl) : diffOver(muA, muH, R, -hl);
    const favN = fav === 'H' ? hN : aN, dogN = fav === 'H' ? aN : hN;
    add({ id: `CRH:${hl}:F`, family: `CRH:${hl}`, exhaustive: true, group: 'corneres', market: `Hándicap córneres ${favN} ${hl}`, label: `${favN} ${hl} córneres`, prob: pFav, basis: cb });
    add({ id: `CRH:${hl}:D`, family: `CRH:${hl}`, exhaustive: true, group: 'corneres', market: `Hándicap córneres ${favN} ${hl}`, label: `${dogN} +${-hl} córneres`, prob: 1 - pFav, basis: cb });
  }

  // ---------- Tiros totales ----------
  // Comprobado en 4.101 partidos (2023-2026): media prevista 25,2 y real 25,3; probabilidades con desvío ≤ 4 puntos.
  let shots: MatchModel['shots'];
  if (home.shots !== undefined && home.shotsAgainst !== undefined && away.shots !== undefined && away.shotsAgainst !== undefined) {
    const s = shrinkTo(leagueMean(ds, fx.competition, 'shots'), SHOT_PRIOR);
    const muH = 0.5 * (s(home.shots, home.n) + s(away.shotsAgainst, away.n)), muA = 0.5 * (s(away.shots, away.n) + s(home.shotsAgainst, home.n));
    const mu = muH + muA, c = Math.round(mu);
    shots = { muH, muA };
    const sb = `Binomial negativa, media ${mu.toFixed(1)} tiros (${hN} ${muH.toFixed(1)} / ${aN} ${muA.toFixed(1)})`;
    for (const d of [-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5]) {
      const L = c + d, pO = 1 - negBinCdf(Math.floor(L), mu, 80);
      add({ id: `SHT:${L}:O`, family: `SHT:${L}`, exhaustive: true, group: 'tiros', market: `Tiros totales ${L}`, label: `Más de ${L} tiros en el partido`, prob: pO, basis: sb });
      add({ id: `SHT:${L}:U`, family: `SHT:${L}`, exhaustive: true, group: 'tiros', market: `Tiros totales ${L}`, label: `Menos de ${L} tiros en el partido`, prob: 1 - pO, basis: sb });
    }
  }

  // ---------- Tarjetas y faltas ----------
  let cards: MatchModel['cards'];
  if (home.yellow !== undefined && away.yellow !== undefined) {
    const refY = fx.referee?.yellowPerGame;
    // El factor árbitro se contrae al 50 % hacia 1 para no sobrerreaccionar a su muestra
    const refFactor = refY ? 1 + 0.5 * (refY / comp.avgYellow - 1) : 1;
    const close = Math.abs((ht.rank ?? 10) - (at.rank ?? 10)) <= 3 ? 1.04 : 1;
    const muH = home.yellow * refFactor * close;
    const muA = away.yellow * refFactor * close;
    cards = { muH, muA, refFactor };
    const R = 12;
    const muT = muH + muA;
    const cbase = `Binomial negativa, media ${muT.toFixed(2)} amarillas${refY ? `, árbitro ×${refFactor.toFixed(2)}` : ', árbitro desconocido'}`;
    for (const L of [2.5, 3.5, 4.5, 5.5]) {
      const pO = 1 - negBinCdf(Math.floor(L), muT, R * 2);
      add({ id: `CRD:${L}:O`, family: `CRD:${L}`, exhaustive: true, group: 'tarjetas', market: `Tarjetas totales ${L}`, label: `Más de ${L} tarjetas`, prob: pO, basis: cbase, dataGaps: refY ? [] : ['Árbitro no confirmado'] });
      add({ id: `CRD:${L}:U`, family: `CRD:${L}`, exhaustive: true, group: 'tarjetas', market: `Tarjetas totales ${L}`, label: `Menos de ${L} tarjetas`, prob: 1 - pO, basis: cbase, dataGaps: refY ? [] : ['Árbitro no confirmado'] });
    }
    for (const [side, mu, nm] of [['H', muH, hN], ['A', muA, aN]] as const) {
      for (const L of [1.5, 2.5]) {
        const pO = 1 - negBinCdf(Math.floor(L), mu, R);
        add({ id: `CRT2:${side}:${L}:O`, family: `CRT2:${side}:${L}`, exhaustive: true, group: 'tarjetas', market: `Tarjetas ${nm} ${L}`, label: `${nm} más de ${L} tarjetas`, prob: pO, basis: cbase });
        add({ id: `CRT2:${side}:${L}:U`, family: `CRT2:${side}:${L}`, exhaustive: true, group: 'tarjetas', market: `Tarjetas ${nm} ${L}`, label: `${nm} menos de ${L} tarjetas`, prob: 1 - pO, basis: cbase });
      }
    }
  }
  let fouls: MatchModel['fouls'];
  if (home.fouls !== undefined && away.fouls !== undefined) {
    const mu = home.fouls + away.fouls;
    fouls = { mu };
    const L = Math.round(mu) - 0.5;
    const pO = 1 - negBinCdf(Math.floor(L), mu, 60);
    add({ id: `FOU:${L}:O`, family: `FOU:${L}`, exhaustive: true, group: 'tarjetas', market: `Faltas totales ${L}`, label: `Más de ${L} faltas`, prob: pO, basis: `Binomial negativa, media ${mu.toFixed(1)}` });
    add({ id: `FOU:${L}:U`, family: `FOU:${L}`, exhaustive: true, group: 'tarjetas', market: `Faltas totales ${L}`, label: `Menos de ${L} faltas`, prob: 1 - pO, basis: `Binomial negativa, media ${mu.toFixed(1)}` });
  }

  // ---------- Jugadores ----------
  for (const p of ds.players) {
    if (p.teamId !== fx.homeId && p.teamId !== fx.awayId) continue;
    if (playerUnavailable(p, fx2)) continue;
    const isHome = p.teamId === fx.homeId;
    const lu = isHome ? fx.lineups?.home : fx.lineups?.away;
    let pp = { ...p };
    const gaps: string[] = [];
    const confirmedXI = lu?.status === 'confirmada';
    if (confirmedXI) pp.startProb = lu!.starters.some((s) => s === p.id || matchesPlayer(s, p)) ? 1 : 0.15;
    const em = expectedMinutes(pp);
    if (!em.known) gaps.push('Titularidad desconocida');
    else if (!confirmedXI && (pp.startProb ?? 0) < 0.7) gaps.push(`Titularidad incierta (${Math.round((pp.startProb ?? 0) * 100)} %)`);
    else if (p.startProbEstimated && !confirmedXI) gaps.push('Titularidad estimada por historial (XI no confirmado)');
    if (p.minutes < 450) gaps.push('Muestra de minutos pequeña (<450)');
    const doubt = fx2.find((a) => isSamePlayer(a, p) && a.status === 'duda');
    if (doubt) gaps.push('Jugador en duda');
    const teamLam = isHome ? lambdaH : lambdaA;
    const teamRating = isHome ? home : away;
    const mf = clamp(teamLam / Math.max(0.3, teamRating.attack), 0.6, 1.6);
    const mins = minutesIfPlays(pp).minutes;
    const pos = p.position;
    const nm = p.name;
    const tag = `${Math.round(mins)}' esperados si juega${em.known ? '' : ' (estimados por historial)'}, factor partido ×${mf.toFixed(2)} · condicionado a que juegue (estas apuestas se suelen anular si no participa)`;
    if (pos !== 'GK') {
      const xg90 = rate90(p.xg ?? p.goals * 0.9, p.minutes, 'xg', pos);
      const pGoal = 1 - Math.exp(-xg90 * (mins / 90) * mf);
      add({ id: `PG:${p.id}`, family: `PG:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Goleador (en cualquier momento)', label: `${nm} marca`, prob: pGoal, playerId: p.id, lineupDependent: true, dataGaps: [...gaps, ...(p.xg === undefined ? ['Sin xG individual'] : [])], basis: `xG/90 ${xg90.toFixed(2)} (contraído), ${tag}` });
      const sot90 = rate90(p.sot, p.minutes, 'sot', pos);
      const lSot = sot90 * (mins / 90) * Math.pow(mf, 0.8);
      add({ id: `PSOT:${p.id}`, family: `PSOT:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Tiros a puerta 1+', label: `${nm} 1+ tiro a puerta`, prob: 1 - Math.exp(-lSot), playerId: p.id, lineupDependent: true, dataGaps: [...gaps, ...(p.sot === undefined ? ['Sin datos de tiros a puerta'] : [])], basis: `Tiros a puerta/90 ${sot90.toFixed(2)}, ${tag}` });
      add({ id: `PSOT2:${p.id}`, family: `PSOT2:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Tiros a puerta 2+', label: `${nm} 2+ tiros a puerta`, prob: 1 - poissonCdf(1, lSot), playerId: p.id, lineupDependent: true, dataGaps: [...gaps, ...(p.sot === undefined ? ['Sin datos de tiros a puerta'] : [])], basis: `Tiros a puerta/90 ${sot90.toFixed(2)}, ${tag}` });
      const sh90 = rate90(p.shots, p.minutes, 'shots', pos);
      const lSh = sh90 * (mins / 90) * Math.pow(mf, 0.8);
      const shGaps = [...gaps, ...(p.shots === undefined ? ['Sin datos de tiros'] : [])];
      add({ id: `PSH1:${p.id}`, family: `PSH1:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Tiros 1+', label: `${nm} 1+ tiro`, prob: 1 - Math.exp(-lSh), playerId: p.id, lineupDependent: true, dataGaps: shGaps, basis: `Tiros/90 ${sh90.toFixed(2)}, ${tag}` });
      add({ id: `PSH2:${p.id}`, family: `PSH2:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Tiros 2+', label: `${nm} 2+ tiros`, prob: 1 - poissonCdf(1, lSh), playerId: p.id, lineupDependent: true, dataGaps: shGaps, basis: `Tiros/90 ${sh90.toFixed(2)}, ${tag}` });
      add({ id: `PSH3:${p.id}`, family: `PSH3:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Tiros 3+', label: `${nm} 3+ tiros`, prob: 1 - poissonCdf(2, lSh), playerId: p.id, lineupDependent: true, dataGaps: shGaps, basis: `Tiros/90 ${sh90.toFixed(2)}, ${tag}` });
      const xa90 = rate90(p.xa ?? p.assists * 0.85, p.minutes, 'xa', pos);
      add({ id: `PA:${p.id}`, family: `PA:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Asistencia', label: `${nm} asiste`, prob: 1 - Math.exp(-xa90 * (mins / 90) * mf), playerId: p.id, lineupDependent: true, dataGaps: [...gaps, ...(p.xa === undefined ? ['Sin xA individual'] : [])], basis: `xA/90 ${xa90.toFixed(2)}, ${tag}` });
      // Faltas cometidas (premierleague.com, laliga.com, legaseriea.it)
      if (p.fouls !== undefined) {
        // Tasa propia del jugador (ya incluye el estilo de su equipo); sin ajuste por rival: no hay «faltas recibidas» por equipo
        const f90 = rate90(p.fouls, p.minutes, 'fouls', pos);
        const lF = f90 * (mins / 90);
        const fb = `Faltas/90 ${f90.toFixed(2)} (contraídas), ${Math.round(mins)}' esperados`;
        add({ id: `PF1:${p.id}`, family: `PF1:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Faltas cometidas 1+', label: `${nm} 1+ falta`, prob: 1 - Math.exp(-lF), playerId: p.id, lineupDependent: true, dataGaps: gaps, basis: fb });
        add({ id: `PF2:${p.id}`, family: `PF2:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Faltas cometidas 2+', label: `${nm} 2+ faltas`, prob: 1 - poissonCdf(1, lF), playerId: p.id, lineupDependent: true, dataGaps: gaps, basis: fb });
      }
      if (p.tackles !== undefined && (pos === 'DF' || pos === 'MF')) {
        const t90 = rate90(p.tackles, p.minutes, 'tackles', pos);
        add({ id: `PT2:${p.id}`, family: `PT2:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Entradas 2+', label: `${nm} 2+ entradas`, prob: 1 - poissonCdf(1, t90 * (mins / 90)), playerId: p.id, lineupDependent: true, dataGaps: gaps, basis: `Entradas/90 ${t90.toFixed(2)}, ${Math.round(mins)}' esperados` });
      }
    } else if (p.savePct !== undefined) {
      const opp = isHome ? away : home;
      const oppLam = isHome ? lambdaA : lambdaH;
      if (opp.sot !== undefined) {
        const lSot = opp.sot * Math.pow(oppLam / Math.max(0.3, opp.attack), 0.7);
        const lSaves = lSot * p.savePct * (mins / 90);
        add({ id: `PSV3:${p.id}`, family: `PSV3:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Paradas 3+', label: `${nm} 3+ paradas`, prob: 1 - poissonCdf(2, lSaves), playerId: p.id, lineupDependent: true, dataGaps: gaps, basis: `Tiros a puerta rivales esperados ${lSot.toFixed(1)} × ${Math.round(p.savePct * 100)} % paradas` });
      }
    }
    const y90 = rate90(p.yellow, p.minutes, 'yellow', pos);
    const rf = cards?.refFactor ?? 1;
    add({ id: `PC:${p.id}`, family: `PC:${p.id}`, exhaustive: false, group: 'jugadores', market: 'Jugador amonestado', label: `${nm} ve tarjeta`, prob: 1 - Math.exp(-y90 * (mins / 90) * rf), playerId: p.id, lineupDependent: true, dataGaps: gaps, basis: `Amarillas/90 ${y90.toFixed(2)}, árbitro ×${rf.toFixed(2)}, ${Math.round(mins)}' esperados` });
  }

  // Solo Elo: todas las selecciones avisan de la laguna (no entran en combinadas estrictas ni «con sentido»)
  if (eloOnly) for (const x of sel) x.dataGaps.push(`Sin forma reciente de ${home.n < 3 ? ht.short : at.short}: probabilidad solo con Elo propio`);
  return {
    fixture: fx, home, away, baseLambdaH, baseLambdaA, lambdaH, lambdaA, adjustments, matrix,
    probs: { H: pH, D: pD, A: pA }, mc, corners, shots, cards, fouls, selections: sel, usesXg, sampleSize, notes,
  };
}

export function labelStatus(s: Availability['status']): string {
  return { confirmado: 'Confirmado', muy_probable: 'Muy probable', duda: 'Duda', no_disponible: 'No disponible', no_verificado: 'Información no verificada' }[s];
}

/** Ligas con córneres y tiros por partido (football-data.co.uk y, en Europa, BSD) para liquidar esas apuestas. */
export const CORNER_COMPS = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'EL'];

/** Liquida una selección a partir del marcador final (y, si hacen falta, los córneres, el descanso y los tiros). */
export function settleSelection(
  selectionId: string, home: number, away: number, corners?: { home: number; away: number },
  extra: { ht?: { home: number; away: number }; shots?: { home: number; away: number } } = {},
): 'ganada' | 'perdida' | 'nula' | undefined {
  const [k, a, b] = selectionId.split(':');
  const tot = home + away;
  const win = (c: boolean) => (c ? 'ganada' : 'perdida');
  switch (k) {
    case '1X2': return win(a === 'H' ? home > away : a === 'D' ? home === away : away > home);
    case 'DC': return win(a === '1X' ? home >= away : a === '12' ? home !== away : away >= home);
    case 'DNB': return home === away ? 'nula' : win(a === 'H' ? home > away : away > home);
    case 'AH': { const L = parseFloat(a); const m = home - away + L; return win(b === 'H' ? m > 0 : m < 0); }
    case 'OU': return win(b === 'O' ? tot > parseFloat(a) : tot < parseFloat(a));
    case 'BTTS': return win(a === 'Y' ? home > 0 && away > 0 : !(home > 0 && away > 0));
    case 'TT': { const g = a === 'H' ? home : away; const L = parseFloat(b); const o = selectionId.endsWith(':O'); return win(o ? g > L : g < L); }
    case 'CRN': { if (!corners) return undefined; const c = corners.home + corners.away; return win(b === 'O' ? c > parseFloat(a) : c < parseFloat(a)); }
    case 'CRT': { if (!corners) return undefined; const c = a === 'H' ? corners.home : corners.away; const L = parseFloat(b); return win(selectionId.endsWith(':O') ? c > L : c < L); }
    case 'SHT': { if (!extra.shots) return undefined; const t = extra.shots.home + extra.shots.away; return win(b === 'O' ? t > parseFloat(a) : t < parseFloat(a)); }
  }
  // Mercados por partes: hace falta el marcador al descanso
  const ht = extra.ht;
  if (!ht || ht.home > home || ht.away > away) return undefined;
  const sh = home - ht.home, sa = away - ht.away;
  switch (k) {
    case '1H': return win(b === 'O' ? ht.home + ht.away > parseFloat(a) : ht.home + ht.away < parseFloat(a));
    case '2H': return win(b === 'O' ? sh + sa > parseFloat(a) : sh + sa < parseFloat(a));
    case 'H1': return win(a === 'H' ? ht.home > ht.away : a === 'D' ? ht.home === ht.away : ht.away > ht.home);
    case 'H1DC': return win(a === '1X' ? ht.home >= ht.away : a === '12' ? ht.home !== ht.away : ht.away >= ht.home);
    case 'WEH': { const w = a === 'H' ? ht.home > ht.away || sh > sa : ht.away > ht.home || sa > sh; return win(b === 'Y' ? w : !w); }
    case 'T1H': { const g = a === 'H' ? ht.home : ht.away; const L = parseFloat(b); return win(selectionId.endsWith(':O') ? g > L : g < L); }
    default: return undefined;
  }
}

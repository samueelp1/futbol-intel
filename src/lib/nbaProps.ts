// Mercados de jugadores NBA (puntos, rebotes, asistencias, triples) con el registro partido a partido de nba.com.
//  · Minutos esperados: media ponderada de los últimos 20 partidos jugados (algo más de peso a lo reciente).
//  · Producción por minuto: toda la temporada (dar más peso a lo reciente NO mejoró el error fuera de muestra).
//  · Ajuste por rival en puntos, rebotes y asistencias (lo que concede frente a la media, contraído con 8 partidos
//    virtuales): mejora ligeramente el error fuera de muestra. En triples no mejora y no se aplica.
//  · Distribución: binomial negativa. La dispersión y el sesgo se MIDEN fuera de muestra: cada partido de la temporada
//    se predice solo con los anteriores (validación hacia delante), y de ahí salen r, el factor de calibración y el error.
//  · Sin parte de lesiones: si un jugador no jugó el último partido de su equipo, no se recomienda.
import type { NbaDataset, NbaGame, NbaLog, NbaPlayer } from '../types';
import type { NbaConfidence, NbaSelection } from './nba';
import { expectedValue, fairPower, impliedProb } from './odds';
import { clamp, negBinCdf } from './stats';

export type PropStat = 'PTS' | 'REB' | 'AST' | 'FG3';
export const PROP_STATS: Record<PropStat, { label: string; short: string; idx: 4 | 5 | 6 | 7 }> = {
  PTS: { label: 'Puntos', short: 'pts', idx: 4 },
  REB: { label: 'Rebotes', short: 'reb', idx: 5 },
  AST: { label: 'Asistencias', short: 'ast', idx: 6 },
  FG3: { label: 'Triples', short: 'triples', idx: 7 },
};
export const PROP_KEYS = Object.keys(PROP_STATS) as PropStat[];

const MIN_GAMES = 8; // partidos jugados mínimos para proyectar
const PRIOR_MIN = 10; // minutos virtuales a la media de la liga (solo protege a quien tiene pocos minutos)
const OPP_PRIOR = 8; // partidos virtuales en el ajuste por rival

export interface PropFitStat {
  /** "size" de la binomial negativa (var = mu + mu²/r) */
  r: number;
  /** calibración multiplicativa (real / previsto) */
  calib: number;
  mae: number;
  maeNaive: number;
  n: number;
  /** calibración de la línea más cercana a la previsión: probabilidad media prevista de «más» vs frecuencia real */
  pOverPred: number;
  pOverReal: number;
}
export interface PropsFit {
  stats: Record<PropStat, PropFitStat>;
  lgRate: Record<PropStat, number>;
  opp: Record<string, Record<PropStat, number>>;
  teamLast: Record<string, string>;
  players: number;
}

interface Proj { mu: number; min: number; minCv: number; rate: number; n: number }

/** Proyección de una estadística con los partidos dados (orden cronológico). */
function project(logs: NbaLog[], s: PropStat, lgRate: number, oppF = 1, calib = 1): Proj | null {
  const played = logs.filter((l) => l[3] > 0);
  if (played.length < MIN_GAMES) return null;
  const idx = PROP_STATS[s].idx;
  const recent = played.slice(-20).reverse();
  let sw = 0, sm = 0;
  recent.forEach((l, k) => { const w = Math.pow(0.92, k); sw += w; sm += w * l[3]; });
  const min = sm / sw;
  let sv = 0;
  recent.forEach((l, k) => { sv += Math.pow(0.92, k) * (l[3] - min) ** 2; });
  const minCv = Math.sqrt(sv / sw) / Math.max(1, min);
  let wx = 0, wm = 0;
  for (const l of played) { wx += l[idx]; wm += l[3]; }
  const rate = (wx + PRIOR_MIN * lgRate) / (wm + PRIOR_MIN);
  return { mu: Math.max(0.05, rate * min * oppF * calib), min, minCv, rate, n: played.length };
}

/** P(X > línea) con línea .5 */
export const pOver = (line: number, mu: number, r: number) => 1 - negBinCdf(Math.floor(line), mu, r);

export function fitProps(ds: NbaDataset): PropsFit | null {
  const players = Object.values(ds.players ?? {});
  if (!players.length) return null;
  // Media de la liga por minuto
  const lgRate = {} as Record<PropStat, number>;
  const totMin = players.reduce((a, p) => a + p.logs.reduce((b, l) => b + l[3], 0), 0) || 1;
  for (const s of PROP_KEYS) lgRate[s] = players.reduce((a, p) => a + p.logs.reduce((b, l) => b + l[PROP_STATS[s].idx], 0), 0) / totMin;
  // Lo que concede cada rival por partido (suma de los jugadores que se enfrentaron a él)
  const allowed = new Map<string, { dates: Set<string>; v: Record<PropStat, number> }>();
  for (const p of players) for (const l of p.logs) {
    const a = allowed.get(l[1]) ?? { dates: new Set<string>(), v: { PTS: 0, REB: 0, AST: 0, FG3: 0 } };
    a.dates.add(l[0]);
    for (const s of PROP_KEYS) a.v[s] += l[PROP_STATS[s].idx];
    allowed.set(l[1], a);
  }
  const opp: PropsFit['opp'] = {};
  for (const s of PROP_KEYS) {
    if (s === 'FG3') { for (const t of allowed.keys()) (opp[t] ??= { PTS: 1, REB: 1, AST: 1, FG3: 1 }).FG3 = 1; continue; }
    const per = [...allowed.values()].filter((a) => a.dates.size).map((a) => a.v[s] / a.dates.size);
    const lg = per.reduce((a, b) => a + b, 0) / Math.max(1, per.length);
    for (const [t, a] of allowed) {
      const n = a.dates.size;
      (opp[t] ??= { PTS: 1, REB: 1, AST: 1, FG3: 1 })[s] = lg > 0 ? ((n ? a.v[s] / n : lg) * n + lg * OPP_PRIOR) / (n + OPP_PRIOR) / lg : 1;
    }
  }
  // Último partido de cada equipo según nba.com (máxima fecha entre sus jugadores actuales)
  const teamLast: Record<string, string> = {};
  for (const p of players) { const d = p.logs[p.logs.length - 1]?.[0]; if (d && (!teamLast[p.teamId] || d > teamLast[p.teamId])) teamLast[p.teamId] = d; }

  // Validación hacia delante: dispersión, calibración y error frente a la media simple
  const stats = {} as Record<PropStat, PropFitStat>;
  for (const s of PROP_KEYS) {
    const idx = PROP_STATS[s].idx;
    let n = 0, sx = 0, smu = 0, smu2 = 0, sres = 0, ae = 0, aeN = 0;
    const pairs: { x: number; mu: number }[] = [];
    for (const p of players) {
      const played = p.logs.filter((l) => l[3] > 0);
      for (let i = Math.max(MIN_GAMES, played.length - 30); i < played.length; i++) {
        const prior = played.slice(0, i);
        const pr = project(prior, s, lgRate[s]);
        if (!pr || pr.min < 15) continue;
        const x = played[i][idx];
        n++; sx += x; smu += pr.mu; smu2 += pr.mu * pr.mu; sres += (x - pr.mu) ** 2 - pr.mu;
        ae += Math.abs(x - pr.mu);
        aeN += Math.abs(x - prior.reduce((a, l) => a + l[idx], 0) / prior.length);
        pairs.push({ x, mu: pr.mu });
      }
    }
    const calib = n ? clamp(sx / smu, 0.9, 1.1) : 1;
    const r = sres > 0 ? clamp((smu2 * calib * calib) / sres, 1, 200) : 200;
    let pp = 0, pr = 0;
    for (const q of pairs) { const mu = q.mu * calib; const L = Math.max(0.5, Math.round(mu) - 0.5); pp += pOver(L, mu, r); pr += q.x > L ? 1 : 0; }
    stats[s] = { r, calib, mae: n ? ae / n : 0, maeNaive: n ? aeN / n : 0, n, pOverPred: n ? pp / n : 0, pOverReal: n ? pr / n : 0 };
  }
  return { stats, lgRate, opp, teamLast, players: players.length };
}

export interface PlayerProjection {
  player: NbaPlayer;
  teamId: string;
  oppId: string;
  active: boolean;
  games: number;
  min: number;
  minCv: number;
  mu: Record<PropStat, number>;
  last5: Record<PropStat, number>;
  season: Record<PropStat, number>;
}

/** Proyección de los jugadores de un partido (solo los que tienen minutos relevantes). */
export function projectGame(ds: NbaDataset, fit: PropsFit, g: NbaGame, minMinutes = 15): PlayerProjection[] {
  const out: PlayerProjection[] = [];
  for (const p of Object.values(ds.players ?? {})) {
    if (p.teamId !== g.homeId && p.teamId !== g.awayId) continue;
    const oppId = p.teamId === g.homeId ? g.awayId : g.homeId;
    const mu = {} as Record<PropStat, number>, last5 = {} as Record<PropStat, number>, season = {} as Record<PropStat, number>;
    let base: Proj | null = null;
    const played = p.logs.filter((l) => l[3] > 0);
    for (const s of PROP_KEYS) {
      const pr = project(p.logs, s, fit.lgRate[s], fit.opp[oppId]?.[s] ?? 1, fit.stats[s].calib);
      if (!pr) break;
      base = pr;
      mu[s] = pr.mu;
      const idx = PROP_STATS[s].idx;
      last5[s] = played.slice(-5).reduce((a, l) => a + l[idx], 0) / Math.min(5, played.length);
      season[s] = played.reduce((a, l) => a + l[idx], 0) / played.length;
    }
    if (!base || base.min < minMinutes) continue;
    out.push({ player: p, teamId: p.teamId, oppId, active: p.logs[p.logs.length - 1]?.[0] === fit.teamLast[p.teamId], games: base.n, min: base.min, minCv: base.minCv, mu, last5, season });
  }
  return out.sort((a, b) => b.mu.PTS - a.mu.PTS);
}

const MODEL_W = 0.35; // el mercado de jugadores es menos eficiente que el de partido, pero sin lesiones/minutos oficiales
const MIN_EV = 0.03;

/** Selecciones de jugador con cuota (cargadas bajo demanda), mezcladas con el mercado sin margen. */
export function evaluateNbaProps(ds: NbaDataset, fit: PropsFit, now = Date.now()): NbaSelection[] {
  const quotes = ds.props ?? [];
  if (!quotes.length) return [];
  const byGame = new Map<string, typeof quotes>();
  for (const q of quotes) byGame.set(q.fixtureId, [...(byGame.get(q.fixtureId) ?? []), q]);
  type Raw = Omit<NbaSelection, 'estimated' | 'confidence' | 'isValue' | 'recommended' | 'prob'> & { pj: PlayerProjection; stat: PropStat; side: 'O' | 'U'; fam: string };
  const raw: Raw[] = [];
  for (const [gid, qs] of byGame) {
    const g = ds.games.find((x) => x.id === gid);
    if (!g || g.status !== 'programado' || new Date(g.datetime).getTime() < now - 3 * 3600e3) continue;
    const proj = new Map(projectGame(ds, fit, g, 0).map((p) => [p.player.id, p]));
    const H = ds.teams[g.homeId], A = ds.teams[g.awayId];
    for (const q of qs) {
      const [, st, ls, side, pid] = q.selectionId.split(':');
      const stat = st as PropStat, line = Number(ls), pj = proj.get(pid);
      if (!pj || !PROP_STATS[stat]) continue;
      const mu = pj.mu[stat], po = pOver(line, mu, fit.stats[stat].r);
      const S = PROP_STATS[stat];
      const oppAbbr = ds.teams[pj.oppId]?.abbr ?? '';
      const of = fit.opp[pj.oppId]?.[stat] ?? 1;
      raw.push({
        id: q.selectionId, gameId: gid, kickoff: g.datetime, gameLabel: `${A?.name} @ ${H?.name}`,
        label: `${pj.player.name} ${side === 'O' ? 'más' : 'menos'} de ${line} ${S.short}`,
        market: `${S.label} de jugador · ${ds.teams[pj.teamId]?.abbr}`,
        rawProb: side === 'O' ? po : 1 - po, odds: q.price, bookmaker: q.bookmaker, implied: impliedProb(q.price),
        reasons: [
          `Previsión ${mu.toFixed(1)} ${S.short} en ~${pj.min.toFixed(0)} min (temporada ${pj.season[stat].toFixed(1)}, últimos 5 ${pj.last5[stat].toFixed(1)})`,
          ...(stat === 'FG3' ? [] : [`${oppAbbr} concede ${of >= 1 ? '+' : ''}${((of - 1) * 100).toFixed(0)} % de ${S.label.toLowerCase()} respecto a la media`]),
        ],
        risks: [], pj, stat, side: side as 'O' | 'U', fam: `${gid}|${stat}:${ls}:${pid}`, playerId: pid, propStat: stat,
      });
    }
  }
  // Probabilidad justa del mercado (método de potencia) por pareja más/menos
  const fam = new Map<string, Raw[]>();
  for (const r of raw) fam.set(r.fam, [...(fam.get(r.fam) ?? []), r]);
  for (const list of fam.values()) if (list.length === 2) { const f = fairPower(list.map((x) => x.odds!)); list.forEach((x, i) => { x.fair = f[i]; }); }
  // Sesgo sistemático del modelo frente al mercado por estadística y lado (mín. 15 casos)
  const gaps = new Map<string, number[]>();
  for (const r of raw) if (r.fair !== undefined) gaps.set(`${r.stat}:${r.side}`, [...(gaps.get(`${r.stat}:${r.side}`) ?? []), r.rawProb - r.fair]);
  const bias = new Map([...gaps].filter(([, v]) => v.length >= 15).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]));
  return raw.map(({ pj, stat, side, fam: _f, ...r }) => {
    const prob = clamp(r.rawProb - (bias.get(`${stat}:${side}`) ?? 0), 0.01, 0.99);
    const estimated = r.fair !== undefined ? MODEL_W * prob + (1 - MODEL_W) * r.fair : prob;
    const ev = expectedValue(estimated, r.odds!);
    const gap = r.fair !== undefined ? Math.abs(prob - r.fair) : 1;
    const risks = ['Sin parte oficial de lesiones ni alineación confirmada: comprueba que juega y sus minutos antes de apostar.'];
    if (!pj.active) risks.unshift('No jugó el último partido de su equipo (posible baja).');
    if (pj.minCv > 0.25) risks.push(`Minutos irregulares (variación ${(pj.minCv * 100).toFixed(0)} %).`);
    if (gap > 0.08) risks.push(`El modelo (${(prob * 100).toFixed(0)} %) se aparta del mercado (${((r.fair ?? 0) * 100).toFixed(0)} %): suele indicar información que el modelo no ve (bajas, rol).`);
    const confidence: NbaConfidence = !pj.active || r.fair === undefined || gap > 0.15 ? 'Sin recomendación' : gap <= 0.08 && pj.games >= 10 && pj.minCv <= 0.25 ? 'Media' : 'Baja';
    const isValue = ev > MIN_EV;
    return { ...r, prob, estimated, ev, confidence, isValue, recommended: isValue && confidence === 'Media', risks };
  });
}

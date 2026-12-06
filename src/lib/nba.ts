// Modelo NBA basado en resultados: valoración de ataque y defensa por equipo (mínimos cuadrados ponderados con
// contracción), ventaja de campo estimada con los datos, ajuste por partidos en noches seguidas y distribución normal
// del margen y del total (desviaciones medidas en los residuos). Se compara con el mercado sin margen como en fútbol.
import type { NbaDataset, NbaGame, OddsQuote } from '../types';
import { expectedValue, fairPower, impliedProb, overround } from './odds';
import { clamp } from './stats';

export interface NbaRating { teamId: string; games: number; off: number; def: number; net: number; ppg: number; oppg: number; last10: string; streak: string; homeRec: string; awayRec: string; w: number; l: number }
export interface NbaModelOut {
  mu: number;
  hca: number;
  sdMargin: number;
  sdTotal: number;
  b2b: number;
  ratings: Record<string, NbaRating>;
  fitGames: number;
}

export interface NbaPrediction {
  game: NbaGame;
  homePts: number;
  awayPts: number;
  margin: number;
  total: number;
  pHome: number;
  restHome?: number;
  restAway?: number;
  notes: string[];
}

export type NbaConfidence = 'Media' | 'Baja' | 'Sin recomendación';
export interface NbaSelection {
  id: string; // ML:H, SPR:-5.5:H, TOT:221.5:O
  gameId: string;
  label: string;
  market: string;
  kickoff: string;
  gameLabel: string;
  prob: number;
  rawProb: number;
  fair?: number;
  odds?: number;
  bookmaker?: string;
  implied?: number;
  estimated: number;
  ev?: number;
  confidence: NbaConfidence;
  isValue: boolean;
  recommended: boolean;
  reasons: string[];
  risks: string[];
  /** Mercados de jugador */
  playerId?: string;
  propStat?: string;
}

/** Función de distribución normal estándar (aproximación de Abramowitz-Stegun). */
export function phi(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

const daysBetween = (a: string, b: string) => Math.round((new Date(a).getTime() - new Date(b).getTime()) / 86400e3);

/** Ajuste de valoraciones con los partidos terminados (más peso a lo reciente: vida media ~45 días). */
export function fitNba(ds: NbaDataset, now = Date.now()): NbaModelOut {
  const done = ds.games.filter((g) => g.status === 'finalizado' && g.homeScore !== undefined && g.awayScore !== undefined);
  const ids = Object.keys(ds.teams);
  const off: Record<string, number> = {}, def: Record<string, number> = {};
  for (const id of ids) { off[id] = 0; def[id] = 0; }
  const w = (g: NbaGame) => Math.exp((-Math.max(0, now - new Date(g.datetime).getTime()) / 86400e3) / 65);
  const all = done.flatMap((g) => [g.homeScore!, g.awayScore!]);
  let mu = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 114;
  let hca = 2.5;
  const LAMBDA = 4; // contracción: 4 partidos virtuales en la media
  for (let it = 0; it < 40; it++) {
    for (const id of ids) {
      let so = 0, sd = 0, sw = 0;
      for (const g of done) {
        const wt = w(g);
        if (g.homeId === id) { so += wt * (g.homeScore! - mu - hca + def[g.awayId]); sd += wt * (mu + off[g.awayId] - g.awayScore!); sw += wt; }
        else if (g.awayId === id) { so += wt * (g.awayScore! - mu + def[g.homeId]); sd += wt * (mu + hca + off[g.homeId] - g.homeScore!); sw += wt; }
      }
      off[id] = so / (sw + LAMBDA);
      def[id] = sd / (sw + LAMBDA);
    }
    let sh = 0, swh = 0, sm = 0, swm = 0;
    for (const g of done) {
      const wt = w(g);
      sh += wt * (g.homeScore! - (mu + off[g.homeId] - def[g.awayId]));
      swh += wt;
      sm += wt * (g.homeScore! - hca - off[g.homeId] + def[g.awayId] + g.awayScore! - off[g.awayId] + def[g.homeId]);
      swm += 2 * wt;
    }
    if (swh) hca = clamp(sh / swh, 0, 6);
    if (swm) mu = sm / swm;
  }
  // Desviaciones del margen y del total a partir de los residuos
  let rm = 0, rt = 0, n = 0;
  for (const g of done) {
    const ph = mu + hca + off[g.homeId] - def[g.awayId], pa = mu + off[g.awayId] - def[g.homeId];
    rm += (g.homeScore! - g.awayScore! - (ph - pa)) ** 2;
    rt += (g.homeScore! + g.awayScore! - (ph + pa)) ** 2;
    n++;
  }
  const sdMargin = n > 30 ? Math.sqrt(rm / n) : 13;
  const sdTotal = n > 30 ? Math.sqrt(rt / n) : 19;

  const ratings: Record<string, NbaRating> = {};
  for (const id of ids) {
    const gs = done.filter((g) => g.homeId === id || g.awayId === id).sort((a, b) => b.datetime.localeCompare(a.datetime));
    const res = gs.map((g) => ((g.homeId === id ? g.homeScore! > g.awayScore! : g.awayScore! > g.homeScore!) ? 'W' : 'L'));
    const pf = gs.map((g) => (g.homeId === id ? g.homeScore! : g.awayScore!)), pa = gs.map((g) => (g.homeId === id ? g.awayScore! : g.homeScore!));
    const rec = (f: (g: NbaGame) => boolean) => { const x = gs.filter(f); const ww = x.filter((g) => (g.homeId === id ? g.homeScore! > g.awayScore! : g.awayScore! > g.homeScore!)).length; return `${ww}-${x.length - ww}`; };
    let streak = '';
    if (res.length) { let c = 0; for (const r of res) { if (r === res[0]) c++; else break; } streak = `${res[0] === 'W' ? 'G' : 'P'}${c}`; }
    const l10 = res.slice(0, 10);
    ratings[id] = {
      teamId: id, games: gs.length, off: off[id], def: def[id], net: off[id] + def[id],
      ppg: pf.length ? pf.reduce((a, b) => a + b, 0) / pf.length : 0, oppg: pa.length ? pa.reduce((a, b) => a + b, 0) / pa.length : 0,
      last10: `${l10.filter((r) => r === 'W').length}-${l10.filter((r) => r === 'L').length}`, streak,
      homeRec: rec((g) => g.homeId === id), awayRec: rec((g) => g.awayId === id),
      w: res.filter((r) => r === 'W').length, l: res.filter((r) => r === 'L').length,
    };
  }
  return { mu, hca, sdMargin, sdTotal, b2b: -1.5, ratings, fitGames: done.length };
}

/** Días de descanso antes de un partido (1 = jugó el día anterior: noches seguidas). */
function restDays(ds: NbaDataset, teamId: string, game: NbaGame): number | undefined {
  const prev = ds.games.filter((g) => (g.homeId === teamId || g.awayId === teamId) && g.datetime < game.datetime).sort((a, b) => b.datetime.localeCompare(a.datetime))[0];
  return prev ? daysBetween(game.date, prev.date) : undefined;
}

export function predictNba(ds: NbaDataset, m: NbaModelOut, g: NbaGame): NbaPrediction | null {
  const rh = m.ratings[g.homeId], ra = m.ratings[g.awayId];
  if (!rh || !ra || rh.games < 5 || ra.games < 5) return null;
  const restHome = restDays(ds, g.homeId, g), restAway = restDays(ds, g.awayId, g);
  const notes: string[] = [];
  let adjH = 0, adjA = 0;
  // Noches seguidas: −1,5 puntos (supuesto habitual en la literatura; no se estima con estos datos)
  if (restHome === 1) { adjH += m.b2b; notes.push(`${ds.teams[g.homeId]?.abbr} juega en noches seguidas (−1,5 pts)`); }
  if (restAway === 1) { adjA += m.b2b; notes.push(`${ds.teams[g.awayId]?.abbr} juega en noches seguidas (−1,5 pts)`); }
  const homePts = m.mu + m.hca + rh.off - ra.def + adjH;
  const awayPts = m.mu + ra.off - rh.def + adjA;
  const margin = homePts - awayPts, total = homePts + awayPts;
  return { game: g, homePts, awayPts, margin, total, pHome: phi(margin / m.sdMargin), restHome, restAway, notes };
}

const MIN_EV = 0.02;

/** Selecciones con cuota (ganador, hándicap, total), mezcladas con el mercado y con su valor esperado. */
export function evaluateNba(ds: NbaDataset, m: NbaModelOut, now = Date.now()): { predictions: NbaPrediction[]; selections: NbaSelection[] } {
  const predictions: NbaPrediction[] = [];
  const raw: (Omit<NbaSelection, 'estimated' | 'confidence' | 'isValue' | 'recommended' | 'prob'> & { family: string; q?: OddsQuote })[] = [];
  const odds = new Map(ds.odds.filter((o) => o.reference !== false).map((o) => [`${o.fixtureId}|${o.selectionId}`, o]));
  for (const g of ds.games.filter((x) => x.status === 'programado' && new Date(x.datetime).getTime() > now - 3 * 3600e3)) {
    const p = predictNba(ds, m, g);
    if (!p) continue;
    predictions.push(p);
    const H = ds.teams[g.homeId]?.abbr ?? 'L', A = ds.teams[g.awayId]?.abbr ?? 'V';
    const label = `${ds.teams[g.awayId]?.name} @ ${ds.teams[g.homeId]?.name}`;
    const base = { gameId: g.id, kickoff: g.datetime, gameLabel: label, risks: [] as string[] };
    const push = (id: string, family: string, market: string, sel: string, prob: number, reasons: string[]) => {
      const q = odds.get(`${g.id}|${id}`);
      raw.push({ ...base, id, family, market, label: sel, rawProb: prob, q, odds: q?.price, bookmaker: q?.bookmaker, implied: q ? impliedProb(q.price) : undefined, reasons });
    };
    const why = [`Previsión ${A} ${p.awayPts.toFixed(1)} – ${H} ${p.homePts.toFixed(1)} (margen ${p.margin >= 0 ? '+' : ''}${p.margin.toFixed(1)} para ${H}, total ${p.total.toFixed(1)})`, ...p.notes];
    push('ML:H', 'ML', 'Ganador (prórroga incluida)', `Gana ${H}`, p.pHome, why);
    push('ML:A', 'ML', 'Ganador (prórroga incluida)', `Gana ${A}`, 1 - p.pHome, why);
    // Hándicap y total: líneas que ofrece el mercado para este partido
    for (const o of ds.odds.filter((x) => x.fixtureId === g.id && x.reference !== false)) {
      const [k, ls, side] = o.selectionId.split(':');
      const L = Number(ls);
      if (k === 'SPR' && side === 'H') {
        const pc = phi((p.margin + L) / m.sdMargin);
        push(`SPR:${ls}:H`, `SPR:${ls}`, `Hándicap ${H} ${L > 0 ? '+' : ''}${L}`, `${H} ${L > 0 ? '+' : ''}${L}`, pc, why);
        push(`SPR:${ls}:A`, `SPR:${ls}`, `Hándicap ${H} ${L > 0 ? '+' : ''}${L}`, `${A} ${-L > 0 ? '+' : ''}${-L}`, 1 - pc, why);
      }
      if (k === 'TOT' && side === 'O') {
        const po = 1 - phi((L - p.total) / m.sdTotal);
        push(`TOT:${ls}:O`, `TOT:${ls}`, `Total de puntos ${L}`, `Más de ${L}`, po, why);
        push(`TOT:${ls}:U`, `TOT:${ls}`, `Total de puntos ${L}`, `Menos de ${L}`, 1 - po, why);
      }
    }
  }
  // Probabilidad justa por familia (método de potencia) y sesgo sistemático por tipo de mercado
  const fam = new Map<string, typeof raw>();
  for (const r of raw) fam.set(`${r.gameId}|${r.family}`, [...(fam.get(`${r.gameId}|${r.family}`) ?? []), r]);
  for (const list of fam.values()) {
    if (list.length === 2 && list.every((x) => x.q)) {
      const f = fairPower(list.map((x) => x.q!.price));
      list.forEach((x, i) => { x.fair = f[i]; });
      void overround;
    }
  }
  const gaps = new Map<string, number[]>();
  const typeOf = (id: string) => id.split(':')[0] + ':' + id.split(':').pop();
  for (const r of raw) if (r.fair !== undefined) gaps.set(typeOf(r.id), [...(gaps.get(typeOf(r.id)) ?? []), r.rawProb - r.fair]);
  const bias = new Map([...gaps].filter(([, v]) => v.length >= 6).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]));
  const MODEL_W = 0.3; // mercado NBA muy eficiente y sin datos de lesiones: el modelo pesa poco
  const selections: NbaSelection[] = raw.map((r) => {
    const prob = clamp(r.rawProb - (bias.get(typeOf(r.id)) ?? 0), 0.01, 0.99);
    const estimated = r.fair !== undefined ? MODEL_W * prob + (1 - MODEL_W) * r.fair : prob;
    const ev = r.odds ? expectedValue(estimated, r.odds) : undefined;
    const gap = r.fair !== undefined ? Math.abs(prob - r.fair) : 1;
    const rh = m.ratings[ds.games.find((g) => g.id === r.gameId)!.homeId];
    const confidence: NbaConfidence = r.fair === undefined || gap > 0.12 ? 'Sin recomendación' : gap <= 0.07 && (rh?.games ?? 0) >= 10 ? 'Media' : 'Baja';
    const isValue = ev !== undefined && ev > MIN_EV;
    const risks = ['Sin datos de lesiones ni de minutos de jugadores (plan gratuito): una baja de última hora cambia mucho el partido.'];
    if (gap > 0.07) risks.push(`El modelo (${(prob * 100).toFixed(0)} %) se aparta del mercado (${((r.fair ?? 0) * 100).toFixed(0)} %): suele indicar información que el modelo no ve.`);
    return { ...r, prob, estimated, ev, confidence, isValue, recommended: isValue && confidence === 'Media', risks };
  });
  return { predictions, selections };
}

/** Clasificación por conferencias a partir de los partidos terminados. */
export function nbaStandings(ds: NbaDataset, m: NbaModelOut) {
  const rows = Object.values(ds.teams).map((t) => ({ team: t, r: m.ratings[t.id] })).filter((x) => x.r && x.r.games > 0);
  const by = (conf: string) => rows.filter((x) => x.team.conference === conf).sort((a, b) => b.r.w / Math.max(1, b.r.games) - a.r.w / Math.max(1, a.r.games) || b.r.net - a.r.net);
  return { East: by('East'), West: by('West') };
}

// ---------- Combinadas NBA: mismo día, una selección por partido, cuota objetivo ----------
export interface NbaCombo { legs: NbaSelection[]; odds: number; p: number; ev: number; alternatives: number; reason?: string }

export function buildNbaCombo(all: NbaSelection[], target: number, minLegs: number, maxLegs: number, mode: 'probabilidad' | 'valor', day: string, variant = 0): NbaCombo {
  const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
  const lo = target * 0.8, hi = target * 1.3;
  const legLo = Math.max(1.12, Math.pow(target, 1 / maxLegs) * 0.85), legHi = Math.min(6, Math.pow(target, 1 / minLegs) * 1.3);
  const ok = (s: NbaSelection) => s.odds && s.odds >= legLo && s.odds <= legHi && s.confidence === 'Media' && localDay(s.kickoff) === day &&
    (mode === 'valor' ? (s.ev ?? -1) > 0.02 : (s.ev ?? -1) >= -0.03 && s.estimated >= 0.3);
  const score = (s: NbaSelection) => (mode === 'valor' ? s.ev ?? 0 : s.estimated);
  const byGame = new Map<string, NbaSelection[]>();
  for (const s of all.filter(ok)) byGame.set(s.gameId, [...(byGame.get(s.gameId) ?? []), s]);
  const cands = [...byGame.values()].flatMap((l) => l.sort((a, b) => score(b) - score(a)).slice(0, 3)).sort((a, b) => score(b) - score(a)).slice(0, 24);
  if (cands.length < minLegs) return { legs: [], odds: 1, p: 1, ev: 0, alternatives: 0, reason: `Solo ${cands.length} selección(es) de este día superan los criterios. No existe una propuesta suficientemente sólida.` };
  const sols: { legs: NbaSelection[]; odds: number; p: number; obj: number }[] = [];
  const legs: NbaSelection[] = [];
  const used = new Set<string>();
  let nodes = 0;
  const dfs = (start: number, odds: number, p: number) => {
    if (++nodes > 300000) return;
    if (legs.length >= minLegs && odds >= lo && odds <= hi) sols.push({ legs: [...legs], odds, p, obj: mode === 'valor' ? p * odds - 1 : p });
    if (legs.length >= maxLegs || odds > hi) return;
    for (let i = start; i < cands.length; i++) {
      const c = cands[i];
      if (used.has(c.gameId)) continue;
      legs.push(c); used.add(c.gameId);
      dfs(i + 1, odds * c.odds!, p * c.estimated);
      legs.pop(); used.delete(c.gameId);
    }
  };
  dfs(0, 1, 1);
  if (!sols.length) return { legs: [], odds: 1, p: 1, ev: 0, alternatives: 0, reason: `Con las selecciones de este día no se alcanza una cuota cercana a ${target} sin forzar. No existe una propuesta suficientemente sólida.` };
  sols.sort((a, b) => b.obj - a.obj);
  const distinct: typeof sols = [];
  for (const s of sols) {
    const k = new Set(s.legs.map((l) => l.gameId + l.id));
    if (distinct.every((d) => d.legs.filter((l) => k.has(l.gameId + l.id)).length < Math.min(d.legs.length, s.legs.length))) distinct.push(s);
    if (distinct.length >= 10) break;
  }
  const pick = distinct[variant % distinct.length];
  return { legs: pick.legs, odds: pick.odds, p: pick.p, ev: pick.p * pick.odds - 1, alternatives: distinct.length };
}

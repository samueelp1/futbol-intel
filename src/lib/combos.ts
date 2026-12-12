// Constructor de combinadas: búsqueda exhaustiva acotada sobre selecciones que superan el control de calidad.
import { COMPETITIONS } from '../types';
import { CONF_ORDER, type Confidence, type EvaluatedSelection } from './evaluate';

export interface ComboDef {
  key: string;
  label: string;
  target: number;
  minLegs: number;
  maxLegs: number;
}

// Número de patas acorde con la cuota: las cuotas altas se construyen sumando favoritos razonables, no metiendo
// dos o tres selecciones de cuota alta (p. ej. ≈10 con 2 patas exigiría cuotas de 3,2 por pata).
export const COMBO_DEFS: ComboDef[] = [
  { key: 'conservadora', label: 'Conservadora', target: 2, minLegs: 2, maxLegs: 3 },
  { key: 'equilibrada', label: 'Equilibrada', target: 5, minLegs: 3, maxLegs: 4 },
  { key: 'intermedia', label: 'Intermedia', target: 10, minLegs: 4, maxLegs: 5 },
  { key: 'arriesgada', label: 'Arriesgada', target: 20, minLegs: 5, maxLegs: 6 },
  { key: 'muy_arriesgada', label: 'Muy arriesgada', target: 40, minLegs: 6, maxLegs: 8 },
];

/**
 * Patas máximas cuando la combinada se FUERZA (todas las de la cartera diaria se fuerzan): para llegar a ≈20 o ≈40 con
 * selecciones lógicas (cuota ≤ 2,50 y ≥ 45 %) a veces hacen falta más patas que en una combinada normal.
 */
export const FORCED_MAX_LEGS: Record<string, number> = { arriesgada: 8, muy_arriesgada: 10 };
export const maxLegsFor = (def: ComboDef, tier: ComboTier) => (tier === 'forzada' ? Math.max(def.maxLegs, FORCED_MAX_LEGS[def.key] ?? def.maxLegs) : def.maxLegs);

/** Cuota máxima de una pata: nada de «cuotas sin sentido» para inflar la combinada. */
export const LEG_MAX_ODDS = 2.5;
/** Probabilidad mínima estimada de cada pata (también en las forzadas). */
export const LEG_MIN_PROB = 0.45;
/** El empate casi nunca tiene sentido en una combinada: no entra. */
export const isDrawPick = (s: EvaluatedSelection) => s.id === '1X2:D' || s.id === 'H1:D';
/** Veces que una misma selección puede aparecer entre todas las combinadas del día. */
export const MAX_USES: Record<'normal' | 'forzada', number> = { normal: 2, forzada: 3 };
/** Penalización por cada pata ya usada en otra combinada del día: se prefieren combinadas con selecciones distintas. */
const REUSE_PENALTY = 0.8;
export const useKey = (s: EvaluatedSelection) => `${s.fixtureId}|${s.id}`;

export type ComboMode = 'probabilidad' | 'valor';
/**
 * estricta: todas las reglas de calidad y de valor esperado.
 * sensata: respaldo para que haya combinada cada día: favoritos razonables en los que el modelo y el mercado
 * coinciden (nada de «errores de cuota»), sin exigir valor esperado positivo.
 */
/* forzada: último recurso, solo para la cartera diaria (cuotas ≈2, 5 y 10, que se apuestan siempre): las selecciones
 * más probables del día con cuota, sin filtros de calidad, y un margen más amplio alrededor de la cuota objetivo. */
export type ComboTier = 'estricta' | 'sensata' | 'forzada';

export interface ComboResult {
  def: ComboDef;
  mode: ComboMode;
  legs: EvaluatedSelection[];
  totalOdds: number;
  jointProb: number;
  ev: number;
  confidence: Confidence;
  correlationNotes: string[];
  alternatives: number;
  variant: number;
  /** Nivel de exigencia con el que se ha construido */
  tier?: ComboTier;
  noProposalReason?: string;
}

/** Margen alrededor de la cuota objetivo. */
const TOL: Record<ComboTier, [number, number]> = { estricta: [0.8, 1.3], sensata: [0.8, 1.4], forzada: [0.8, 1.5] };

const checkFails = (s: EvaluatedSelection, id: number) => s.checks.find((c) => c.id === id)?.pass === false;

/**
 * Selección «con sentido» para la combinada de respaldo. El ancla es el MERCADO, no el valor esperado:
 *  - favorito según el mercado sin margen (≥ 45 %) y probable para la estimación final (≥ 45 %), cuota 1,10–3;
 *  - el modelo no lo contradice: también le da al menos un 45 %;
 *  - la cuota de Winamax no está descolgada (como mucho un 8 % por encima de la cuota justa): nada de «errores de cuota»;
 *  - lesiones comprobadas y valor esperado no peor que −15 % por pata (el margen de Winamax en el 1X2 ronda el 7-10 %).
 */
export function sensibleForCombos(s: EvaluatedSelection): boolean {
  if (!s.odds || s.odds < 1.1 || s.odds > 3) return false;
  if (s.group === 'jugadores' || s.fair === undefined) return false;
  if (s.fair < 0.45 || s.estimated < 0.45 || s.prob < 0.45) return false;
  if (s.odds * s.fair > 1.08) return false;
  if (checkFails(s, 3)) return false;
  return (s.ev ?? -1) >= -0.15;
}

/**
 * Selección con CUOTA APROXIMADA (ambos marcan, goles, córneres): no hay cuota de mercado con la que contrastar, así
 * que no se le pide valor esperado; se le pide que sea probable (≥ 50 %), datos completos y lesiones comprobadas.
 */
export function estimatedSensible(s: EvaluatedSelection): boolean {
  if (!s.oddsEstimated || s.estimated < 0.5) return false;
  if (s.dataGaps.length) return false;
  return !s.checks.some((c) => c.critical && c.pass === false && c.id !== 6);
}

export function eligibleForCombos(s: EvaluatedSelection, mode: ComboMode, tier: ComboTier = 'estricta'): boolean {
  // Reglas comunes a todos los niveles: sin empates, sin cuotas disparadas y una probabilidad mínima razonable
  if (!s.odds || s.odds > LEG_MAX_ODDS || isDrawPick(s) || s.estimated < LEG_MIN_PROB) return false;
  // Cuota aproximada: nunca en combinadas «estrictas» (no hay valor que medir), sí en las «con sentido» y forzadas
  if (s.oddsEstimated) return mode !== 'valor' && (tier === 'forzada' || (tier === 'sensata' && estimatedSensible(s)));
  if (tier === 'sensata') return sensibleForCombos(s);
  if (tier === 'forzada') return s.odds >= 1.05 && s.group !== 'jugadores';
  if (s.odds < 1.12) return false;
  if (s.confidence !== 'Alta' && s.confidence !== 'Media') return false;
  if (s.checks.some((c) => c.critical && c.pass === false)) return false;
  if (s.dataGaps.length) return false;
  if (mode === 'valor') return (s.ev ?? -1) > 0.02;
  return (s.ev ?? -1) >= -0.03 && s.estimated >= 0.3;
}

const familyType = (s: EvaluatedSelection) => s.id.split(':')[0];
/**
 * Máximo de patas de cada tipo de mercado en una combinada: obliga a mezclar resultado, goles, ambos marcan y córneres
 * en vez de encadenar siempre «gana X».
 */
const TYPE_CAP: Record<string, number> = { '1X2': 4, OU: 3, BTTS: 2, TT: 2, CRN: 2, DC: 3, DNB: 3, AH: 2, '1H': 2, H1: 2, H1DC: 2, WEH: 2, T1H: 2, SHT: 2 };
/** Como mucho la mitad de las patas con cuota aproximada; y, a igualdad, se prefiere la cuota real de la casa. */
const maxEstimated = (n: number) => Math.ceil(n / 2);
const EST_PENALTY = 0.95;
/** Partido de una liga secundaria (Noruega, Portugal…): solo sirve para completar la cuota de una combinada. */
export const isSecondaryLeg = (s: EvaluatedSelection) => !!COMPETITIONS[s.competition as keyof typeof COMPETITIONS]?.secondary;
/** Penalización por pata de liga secundaria: solo entran si hacen falta para llegar a la cuota (o mejoran mucho la combinada). */
const SECONDARY_PENALTY = 0.85;
/** Límite de patas del mismo tipo de mercado. El 1X2 de partidos distintos no tiene esa concentración (y Winamax solo publica el 1X2). */
const tooManyOfType = (legs: EvaluatedSelection[], s: EvaluatedSelection, tier: ComboTier = 'estricta') => {
  const t = familyType(s);
  const cap = tier === 'forzada' ? (t === '1X2' ? 6 : (TYPE_CAP[t] ?? 3) + 1) : TYPE_CAP[t] ?? 3;
  return legs.filter((l) => familyType(l) === t).length >= cap;
};

/** Fecha local (aaaa-mm-dd) del inicio de un partido: las combinadas se construyen con partidos de un mismo día. */
export const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

/** Días con selecciones elegibles para combinadas, en orden. */
export function comboDays(all: EvaluatedSelection[], now = Date.now()): string[] {
  return [...new Set(all.filter((s) => s.odds && new Date(s.kickoff).getTime() > now - 2 * 3600e3).map((s) => localDay(s.kickoff)))].sort();
}

/**
 * Combinada para una cuota objetivo. En el modo «probabilidad», si ninguna combinación supera todas las reglas, se
 * construye la de respaldo «con sentido» (ver sensibleForCombos) para que haya propuesta cada día salvo que no haya
 * nada razonable. El modo «valor» nunca relaja sus reglas.
 */
export function buildCombo(all: EvaluatedSelection[], def: ComboDef, mode: ComboMode, variant = 0, now = Date.now(), day?: string, force = false, uses?: Map<string, number>): ComboResult {
  const strict = searchCombo(all, def, mode, 'estricta', variant, now, day, uses);
  if (!strict.noProposalReason || mode === 'valor') return strict;
  const sens = searchCombo(all, def, mode, 'sensata', variant, now, day, uses);
  if (!sens.noProposalReason) return sens;
  if (force) {
    const forced = searchCombo(all, def, mode, 'forzada', variant, now, day, uses);
    if (!forced.noProposalReason) return forced;
  }
  return { ...strict, noProposalReason: `${strict.noProposalReason} Tampoco hay selecciones «con sentido» suficientes (favoritos en los que modelo y mercado coinciden): ${sens.noProposalReason}` };
}

/**
 * `uses`: veces que cada selección ya se ha usado en otras apuestas del día (cartera diaria). Una selección no puede
 * aparecer en más de MAX_USES apuestas y, entre combinadas posibles, se prefieren las que repiten menos.
 */
function searchCombo(all: EvaluatedSelection[], def: ComboDef, mode: ComboMode, tier: ComboTier, variant: number, now: number, day?: string, uses?: Map<string, number>): ComboResult {
  const base: ComboResult = { def, mode, tier, legs: [], totalOdds: 1, jointProb: 1, ev: 0, confidence: 'Sin recomendación', correlationNotes: [], alternatives: 0, variant };
  const [TOL_LO, TOL_HI] = TOL[tier];
  // Solo partidos que no han empezado (margen 2 h) y, si se indica, todos del mismo día
  const upcoming = all.filter((s) => new Date(s.kickoff).getTime() > now - 2 * 3600e3 && (!day || localDay(s.kickoff) === day));
  // Por partido, como máximo las 3 mejores selecciones candidatas
  const byFx = new Map<string, EvaluatedSelection[]>();
  // Rango de cuota por pata coherente con el objetivo (evita patas de 1.05 para llegar a 40)
  const maxL = maxLegsFor(def, tier);
  const legLo = tier === 'forzada' ? 1.1 : Math.max(1.1, Math.pow(def.target, 1 / maxL) * 0.85);
  const legHi = Math.min(LEG_MAX_ODDS, Math.pow(def.target, 1 / def.minLegs) * (tier === 'forzada' ? 1.45 : 1.3));
  const maxUses = MAX_USES[tier === 'forzada' ? 'forzada' : 'normal'];
  const used = (s: EvaluatedSelection) => uses?.get(useKey(s)) ?? 0;
  for (const s of upcoming.filter((x) => eligibleForCombos(x, mode, tier) && (x.odds as number) >= legLo && (x.odds as number) <= legHi && used(x) < maxUses)) byFx.set(s.fixtureId, [...(byFx.get(s.fixtureId) ?? []), s]);
  const score = (s: EvaluatedSelection) => (mode === 'valor' ? (s.ev ?? 0) : s.estimated) + CONF_ORDER.indexOf(s.confidence) * 0.02;
  let cands: EvaluatedSelection[] = [];
  // Por partido, las 3 mejores de tipos distintos (si no, un partido aportaría tres «más de X goles» casi iguales)
  // y la mejor con cuota real de cada tramo de cuota: la que menos margen deja a la casa (mayor probabilidad × cuota). Con
  // tantos mercados por partido, quedarse solo con las más probables daría siempre cuotas de 1,15-1,30.
  const BANDS = [1.25, 1.45, 1.7, 2, Infinity];
  const bandOf = (x: EvaluatedSelection) => BANDS.findIndex((b) => (x.odds as number) < b);
  const worth = (x: EvaluatedSelection) => (x.ev ?? -1) + CONF_ORDER.indexOf(x.confidence) * 0.02;
  for (const list of byFx.values()) {
    const sorted = [...list].sort((a, b) => score(b) - score(a));
    const seen = new Set<string>();
    const distinct = (x: EvaluatedSelection) => { const t = familyType(x); if (seen.has(t)) return false; seen.add(t); return true; };
    const bands = new Set<number>();
    const real = list.filter((x) => !x.oddsEstimated).sort((a, b) => worth(b) - worth(a))
      .filter((x) => { const b = bandOf(x); if (bands.has(b) || seen.has(familyType(x))) return false; bands.add(b); seen.add(familyType(x)); return true; });
    const est = sorted.filter((x) => x.oddsEstimated).filter(distinct).slice(0, Math.max(0, 3 - real.length));
    cands.push(...real, ...est);
  }
  // Las selecciones aún sin usar suben en la lista (variedad entre las combinadas del día)
  const rank = (s: EvaluatedSelection) => score(s) - 0.06 * used(s);
  // Candidatos repartidos por tramos de cuota: si solo se cogen los más probables, todos tienen cuota 1,15-1,30 y no
  // se llega a las cuotas altas con un número razonable de patas
  const perBand = maxL >= 8 ? 9 : maxL >= 6 ? 7 : 6;
  const banded: EvaluatedSelection[] = [];
  for (let bi = 0; bi < BANDS.length; bi++) {
    const lo = bi ? BANDS[bi - 1] : 0;
    banded.push(...cands.filter((c) => (c.odds as number) >= lo && (c.odds as number) < BANDS[bi]).sort((a, b) => rank(b) - rank(a)).slice(0, perBand));
  }
  cands = banded.sort((a, b) => rank(b) - rank(a));
  const what = tier === 'forzada' ? 'selección(es) con cuota' : tier === 'sensata' ? 'selección(es) con sentido' : `selección(es) superan el control de calidad para el modo «${mode}»`;
  if (cands.length < def.minLegs) {
    return { ...base, noProposalReason: `Solo ${cands.length} ${what}${day ? ' este día' : ''} en el rango de cuota de esta combinada.` };
  }
  const lo = def.target * TOL_LO;
  const hi = def.target * TOL_HI;
  const maxOdds = Math.max(...cands.map((c) => c.odds as number));
  const sols: { legs: EvaluatedSelection[]; odds: number; p: number; obj: number }[] = [];
  const legs: EvaluatedSelection[] = [];
  const usedFx = new Set<string>();
  let nodes = 0;
  const dfs = (start: number, odds: number, p: number) => {
    if (++nodes > 1500000) return;
    // Al menos una pata de una liga principal: las secundarias solo completan
    const nEst = legs.filter((l) => l.oddsEstimated).length;
    if (nEst > maxEstimated(maxL)) return;
    if (legs.length >= def.minLegs && odds >= lo && odds <= hi && nEst <= maxEstimated(legs.length) && (tier === 'forzada' || legs.some((l) => !isSecondaryLeg(l)))) {
      const ev = p * odds - 1;
      const nSec = legs.filter(isSecondaryLeg).length;
      const nReused = legs.filter((l) => used(l) > 0).length;
      const obj = mode === 'valor' ? ev - 0.03 * nSec - 0.05 * nReused : p * Math.pow(SECONDARY_PENALTY, nSec) * Math.pow(REUSE_PENALTY, nReused) * Math.pow(EST_PENALTY, nEst);
      sols.push({ legs: [...legs], odds, p, obj });
    }
    if (legs.length >= maxL || odds > hi) return;
    if (odds * Math.pow(maxOdds, maxL - legs.length) < lo) return;
    for (let i = start; i < cands.length; i++) {
      const c = cands[i];
      if (usedFx.has(c.fixtureId)) continue; // nunca dos selecciones del mismo partido (correlación)
      if (tooManyOfType(legs, c, tier)) continue; // obliga a mezclar tipos de mercado
      if (c.group === 'jugadores' && legs.filter((l) => l.group === 'jugadores').length >= 2) continue;
      legs.push(c);
      usedFx.add(c.fixtureId);
      dfs(i + 1, odds * (c.odds as number), p * c.estimated);
      legs.pop();
      usedFx.delete(c.fixtureId);
    }
  };
  dfs(0, 1, 1);
  if (!sols.length) {
    return { ...base, noProposalReason: `Con las ${cands.length} ${tier === 'sensata' ? 'selecciones con sentido' : 'selecciones fundamentadas'} ${day ? 'de este día ' : ''}no se alcanza una cuota cercana a ${def.target} sin forzar selecciones.` };
  }
  sols.sort((a, b) => b.obj - a.obj);
  // Variantes distintas: se descartan las que son subconjunto/superconjunto de una ya elegida
  const distinct: typeof sols = [];
  for (const s of sols) {
    const ids = new Set(s.legs.map((l) => l.fixtureId + l.id));
    if (distinct.every((d) => d.legs.filter((l) => ids.has(l.fixtureId + l.id)).length < Math.min(d.legs.length, s.legs.length)))
      distinct.push(s);
    if (distinct.length >= 10) break;
  }
  const pick = distinct[variant % distinct.length];
  return { ...finalizeCombo(base, pick.legs), alternatives: distinct.length };
}

/** Cuota total, probabilidad conjunta, VE, confianza y notas de correlación de un conjunto de patas. */
export function finalizeCombo(base: ComboResult, legs: EvaluatedSelection[]): ComboResult {
  const odds = legs.reduce((a, l) => a * (l.odds as number), 1);
  const p = legs.reduce((a, l) => a * l.estimated, 1);
  const minConf = Math.min(...legs.map((l) => CONF_ORDER.indexOf(l.confidence)));
  const conf = Math.max(1, minConf - (legs.length >= 5 ? 1 : 0) - (p < 0.05 ? 1 : 0));
  const notes = [
    'Una sola selección por partido: se evita la correlación intra-partido (p. ej. «gana X» + «over» del mismo encuentro).',
    'La probabilidad conjunta asume independencia entre partidos distintos; es una aproximación razonable pero no exacta (p. ej. condiciones meteorológicas comunes o jornadas con rotaciones generalizadas).',
  ];
  const sameComp = new Map<string, number>();
  for (const l of legs) sameComp.set(l.competition, (sameComp.get(l.competition) ?? 0) + 1);
  if ([...sameComp.values()].some((v) => v >= 3)) notes.push('Tres o más patas de la misma competición y día: posible correlación débil por contexto común.');
  if (base.tier === 'forzada') notes.unshift('Combinada forzada: ninguna combinación pasaba los filtros de calidad ni los «con sentido», así que se han tomado las selecciones más probables del día con cuota. Sin garantías de valor.');
  if (base.tier === 'sensata') notes.unshift('Combinada «con sentido»: ninguna combinación supera hoy todos los filtros de valor, así que se han elegido favoritos razonables en los que el modelo y el mercado coinciden. No busca valor esperado positivo: el VE negativo refleja el margen de la casa en cada pata.');
  const nSec = legs.filter(isSecondaryLeg).length;
  if (nSec) notes.push(`${nSec} pata(s) de ligas secundarias (${[...new Set(legs.filter(isSecondaryLeg).map((l) => COMPETITIONS[l.competition as keyof typeof COMPETITIONS].short))].join(', ')}) para completar la cuota: sin lesiones ni alineaciones de esos equipos; modelo basado en resultados${legs.some((l) => l.competition === 'NOR' && isSecondaryLeg(l)) ? ' (en Noruega sin xG)' : ' y xG'} de football-data.co.uk.`);
  if (legs.some((l) => checkFails(l, 1))) notes.push('Alguna cuota tiene varias horas: compruébala en Winamax antes de apostar.');
  if (legs.some((l) => l.oddsEstimated)) notes.push('Alguna pata lleva cuota APROXIMADA (ambos marcan, goles o córneres): Winamax no la publica en nuestras fuentes y la calculamos con nuestra probabilidad y el margen habitual de la casa. Compruébala antes de apostar.');
  return { ...base, legs, totalOdds: odds, jointProb: p, ev: p * odds - 1, confidence: CONF_ORDER[conf], correlationNotes: notes, noProposalReason: undefined };
}

/**
 * Alternativas para la pata i de una combinada: selecciones que cumplen las mismas reglas (mismo día, elegibles en
 * el modo, sin repetir partido con las otras patas, límites por tipo de mercado y de jugador) y que mantienen la
 * cuota total dentro del margen del objetivo. Ordenadas por lo que optimiza el modo.
 */
export function legAlternatives(c: ComboResult, i: number, all: EvaluatedSelection[], max = 2, now = Date.now()): EvaluatedSelection[] {
  const cur = c.legs[i];
  if (!cur) return [];
  const others = c.legs.filter((_, j) => j !== i);
  const day = localDay(cur.kickoff);
  const tier = c.tier ?? 'estricta';
  const lo = c.def.target * TOL[tier][0], hi = c.def.target * TOL[tier][1];
  const restOdds = others.reduce((a, l) => a * (l.odds as number), 1);
  const restP = others.reduce((a, l) => a * l.estimated, 1);
  const usedFx = new Set(others.map((l) => l.fixtureId));
  const opts = all.filter((s) => {
    if (s.fixtureId === cur.fixtureId && s.id === cur.id) return false;
    if (usedFx.has(s.fixtureId) || localDay(s.kickoff) !== day || new Date(s.kickoff).getTime() < now - 2 * 3600e3) return false;
    if (!eligibleForCombos(s, c.mode, tier)) return false;
    const total = restOdds * (s.odds as number);
    if (total < lo || total > hi) return false;
    if (tooManyOfType(others, s, tier)) return false;
    if (s.group === 'jugadores' && others.filter((l) => l.group === 'jugadores').length >= 2) return false;
    if (isSecondaryLeg(s) && others.every(isSecondaryLeg)) return false; // siempre al menos una pata principal
    return true;
  });
  const obj = (s: EvaluatedSelection) => (c.mode === 'valor' ? restP * s.estimated * restOdds * (s.odds as number) - 1 : restP * s.estimated);
  // Variedad: como mucho una alternativa por partido
  const out: EvaluatedSelection[] = [];
  for (const s of opts.sort((a, b) => obj(b) - obj(a))) {
    if (out.some((o) => o.fixtureId === s.fixtureId)) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

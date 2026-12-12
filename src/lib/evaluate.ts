// Evaluación de cada selección: cuotas, eliminación de margen, mezcla modelo/mercado, valor esperado,
// sistema de confianza, control de calidad (10 comprobaciones) y argumentos a favor / en contra.
import { COMPETITIONS, type Dataset, type Fixture, type OddsQuote } from '../types';
import { buildMatchModel, goalsXgRegression, leagueAverages, type MarketSelection, type MatchModel } from './model';
import { expectedValue, fairPower, impliedProb, overround } from './odds';
import { clamp } from './stats';
import { tacticalNotesForSelection } from './tactics';

export type Confidence = 'Alta' | 'Media' | 'Baja' | 'Sin recomendación';
export const CONF_ORDER: Confidence[] = ['Sin recomendación', 'Baja', 'Media', 'Alta'];

export interface QualityCheck {
  id: number;
  label: string;
  pass: boolean | null;
  critical: boolean;
  detail: string;
}

export interface Argument {
  text: string;
  strong?: boolean;
}

export interface EvaluatedSelection extends MarketSelection {
  fixtureId: string;
  fixtureLabel: string;
  competition: Fixture['competition'];
  kickoff: string;
  odds?: number;
  bookmaker?: string;
  oddsFetchedAt?: string;
  openingPrice?: number;
  oddsVerification?: OddsQuote['verification'];
  implied?: number;
  fair?: number;
  fairMethod?: string;
  margin?: number;
  modelWeight: number;
  estimated: number;
  /** Cuota aproximada calculada por nosotros (la casa no la publica en nuestras fuentes): solo para la cartera diaria */
  oddsEstimated?: boolean;
  ev?: number;
  edge?: number;
  confidence: Confidence;
  confidenceScore: number;
  confidenceFactors: { label: string; value: number }[];
  checks: QualityCheck[];
  pros: Argument[];
  cons: Argument[];
  risks: string[];
  rationaleStat: string;
  rationaleTactic: string;
  isValue: boolean;
  recommended: boolean;
  discardReason?: string;
}

export interface Analysis {
  models: Record<string, MatchModel>;
  selections: EvaluatedSelection[];
  byFixture: Record<string, EvaluatedSelection[]>;
  regression: ReturnType<typeof goalsXgRegression>;
  /** Media real de goles por partido de cada competición (si hay muestra) */
  leagueAvg: ReturnType<typeof leagueAverages>;
  /** Sesgo sistemático medio modelo − mercado por tipo de selección («xg|1X2:D», «goles|OU:2.5:O»…) */
  bias: Record<string, number>;
  computedAt: string;
}

const MIN_EV = 0.02;
const logit = (p: number) => { const q = clamp(p, 0.005, 0.995); return Math.log(q / (1 - q)); };
const MARKET_RELIABILITY: Record<MarketSelection['group'], number> = { resultado: 1, goles: 0.9, corneres: 0.6, tiros: 0.6, tarjetas: 0.5, jugadores: 0.55 };
const ASSUMED_PROP_MARGIN = 0.07;
/** Los mercados de jugador de una sola cara (goleador) llevan mucho más margen */
const ASSUMED_PLAYER_MARGIN = 0.15;

export function fixtureLabel(fx: Fixture, ds: Dataset) {
  return `${ds.teams[fx.homeId]?.name ?? fx.homeId} vs ${ds.teams[fx.awayId]?.name ?? fx.awayId}`;
}

/** Casa con la que se calcula el valor: la de referencia (menor margen), la mejor cuota disponible o una concreta. */
export const BOOK_REFERENCE = '__referencia__';
export const BOOK_BEST = '__mejor__';
/** Fuera de «mejor cuota»: exchanges (cobran comisión que la cuota no refleja) y casas offshore no disponibles en España. */
export const NOT_IN_BEST = /betfair|matchbook|smarkets|\.ag\b|gtbets|everygame|betanything|betanysports/i;

/** Casa con la que apuesta el usuario: todas las cuotas y el valor esperado se calculan con su precio. */
export const PLAY_BOOK = 'Winamax';
/** Casa con la que se calcula el valor: Winamax si hay cuotas suyas (en vivo); si no (modo demo), la de referencia. */
export const bookFor = (ds: Dataset) => (ds.odds.some((q) => q.bookmaker === PLAY_BOOK) ? PLAY_BOOK : BOOK_REFERENCE);

/** Casas con las que se apuesta (las únicas que se muestran). El resto solo sirve de referencia interna. */
export const ALLOWED_BOOKS = ['Bet365', 'Bwin', 'Winamax'];
const hasAllowed = (ds: Dataset) => ds.odds.some((q) => ALLOWED_BOOKS.includes(q.bookmaker));
/** ¿Se puede mostrar/usar esta casa? (en modo demo, sin casas reales, se usan las ficticias) */
export const isUsableBook = (ds: Dataset, name: string) => (hasAllowed(ds) ? ALLOWED_BOOKS.includes(name) : !NOT_IN_BEST.test(name));

/** Casas presentes en los datos, ordenadas por nº de partidos con cuota. */
export function bookmakersIn(ds: Dataset): { name: string; fixtures: number }[] {
  const m = new Map<string, Set<string>>();
  for (const q of ds.odds) if (isUsableBook(ds, q.bookmaker)) m.set(q.bookmaker, (m.get(q.bookmaker) ?? new Set()).add(q.fixtureId));
  return [...m.entries()].map(([name, f]) => ({ name, fixtures: f.size })).sort((a, b) => b.fixtures - a.fixtures || a.name.localeCompare(b.name));
}

export function analyze(ds: Dataset, book: string = BOOK_REFERENCE): Analysis {
  const reg = goalsXgRegression(ds);
  const avgs = leagueAverages(ds);
  const models: Record<string, MatchModel> = {};
  const selections: EvaluatedSelection[] = [];
  const byFixture: Record<string, EvaluatedSelection[]> = {};
  // Referencia (menor margen): de ella sale la probabilidad justa del mercado, sea cual sea la casa elegida
  const refIdx = new Map<string, OddsQuote>();
  for (const q of ds.odds) if (q.reference !== false) refIdx.set(`${q.fixtureId}|${q.selectionId}`, q);
  // Precio con el que se calcula el valor esperado: referencia, mejor cuota o la casa elegida
  const oddsIdx = new Map<string, OddsQuote>();
  const usable = (n: string) => isUsableBook(ds, n);
  if (book === BOOK_REFERENCE) for (const [k, q] of refIdx) oddsIdx.set(k, q);
  else for (const q of ds.odds) {
    const k = `${q.fixtureId}|${q.selectionId}`;
    if (book === BOOK_BEST ? usable(q.bookmaker) && (oddsIdx.get(k)?.price ?? 0) < q.price : q.bookmaker === book) oddsIdx.set(k, q);
  }
  // Para mercados sin casa de referencia (p. ej. córneres o tarjetas de bet365): precios de cada casa utilizable
  const bookIdx = new Map<string, OddsQuote[]>();
  for (const q of ds.odds) if (q.reference === false && usable(q.bookmaker)) bookIdx.set(`${q.fixtureId}|${q.selectionId}`, [...(bookIdx.get(`${q.fixtureId}|${q.selectionId}`) ?? []), q]);

  const pending: { m: MatchModel; quote: (sid: string) => OddsQuote | undefined; refQuote: (sid: string) => OddsQuote | undefined; fairMap: Map<string, { fair: number; margin: number; method: string }> }[] = [];
  for (const fx of ds.fixtures) {
    if (fx.status === 'finalizado' || fx.status === 'aplazado') continue;
    const m = buildMatchModel(fx, ds, reg, avgs);
    if (!m) continue;
    models[fx.id] = m;
    const quote = (sid: string) => oddsIdx.get(`${fx.id}|${sid}`);
    const refQuote = (sid: string) => refIdx.get(`${fx.id}|${sid}`);
    // Probabilidades justas por familia (solo si hay cuotas para todos los resultados de un mercado exhaustivo)
    const families = new Map<string, MarketSelection[]>();
    for (const s of m.selections) families.set(s.family, [...(families.get(s.family) ?? []), s]);
    const fairMap = new Map<string, { fair: number; margin: number; method: string }>();
    for (const [, list] of families) {
      if (!list[0].exhaustive) continue;
      const qs = list.map((s) => refQuote(s.id));
      if (qs.every((q) => q)) {
        const prices = qs.map((q) => (q as OddsQuote).price);
        const fair = fairPower(prices);
        const mg = overround(prices);
        list.forEach((s, i) => fairMap.set(s.id, { fair: fair[i], margin: mg, method: `Método de potencia sobre ${(qs[0] as OddsQuote).bookmaker} (casa de referencia, menor margen)` }));
        continue;
      }
      // Sin referencia: se quita el margen de la casa (de las tres) que tenga el mercado completo con menor margen
      let best: { book: string; prices: number[]; mg: number } | undefined;
      for (const b of ALLOWED_BOOKS) {
        const qb = list.map((s) => bookIdx.get(`${fx.id}|${s.id}`)?.find((q) => q.bookmaker === b));
        const ps = qb.map((q) => q?.price);
        // Cuotas viejas de otra casa (más de 12 h por detrás de las de Winamax) no valen: crearían ventajas falsas
        const t = (q?: OddsQuote) => (q ? new Date(q.fetchedAt).getTime() : 0);
        const play = bookIdx.get(`${fx.id}|${list[0].id}`)?.find((q) => q.bookmaker === PLAY_BOOK);
        if (play && t(qb[0]) < t(play) - 12 * 3600e3) continue;
        if (ps.every((p) => p)) { const mg = overround(ps as number[]); if (!best || mg < best.mg) best = { book: b, prices: ps as number[], mg }; }
      }
      if (best) {
        const bb = best;
        const fair = fairPower(bb.prices);
        list.forEach((s, i) => fairMap.set(s.id, { fair: fair[i], margin: bb.mg, method: `Método de potencia sobre ${bb.book} (sin casa de referencia para este mercado; margen ${(bb.mg * 100).toFixed(1)} %)` }));
      }
    }
    // Doble oportunidad: se deriva de las probabilidades justas del 1X2
    const f1 = (k: string) => fairMap.get(`1X2:${k}`)?.fair;
    if (f1('H') !== undefined && f1('D') !== undefined && f1('A') !== undefined) {
      const mg = fairMap.get('1X2:H')!.margin;
      fairMap.set('DC:1X', { fair: f1('H')! + f1('D')!, margin: mg, method: 'Derivada del 1X2 sin margen' });
      fairMap.set('DC:12', { fair: f1('H')! + f1('A')!, margin: mg, method: 'Derivada del 1X2 sin margen' });
      fairMap.set('DC:X2', { fair: f1('D')! + f1('A')!, margin: mg, method: 'Derivada del 1X2 sin margen' });
    }
    const g1 = (k: string) => fairMap.get(`H1:${k}`)?.fair;
    if (g1('H') !== undefined && g1('D') !== undefined && g1('A') !== undefined) {
      const x = { margin: fairMap.get('H1:H')!.margin, method: 'Derivada del resultado de la 1.ª parte sin margen' };
      fairMap.set('H1DC:1X', { fair: g1('H')! + g1('D')!, ...x });
      fairMap.set('H1DC:12', { fair: g1('H')! + g1('A')!, ...x });
      fairMap.set('H1DC:X2', { fair: g1('D')! + g1('A')!, ...x });
    }
    pending.push({ m, quote, refQuote, fairMap });
  }

  // Sesgo sistemático: si en un mercado (p. ej. el empate) el modelo se aparta del mercado sin margen en la misma
  // dirección en muchos partidos, eso es un sesgo del modelo, no valor. Se mide la desviación media por tipo de
  // selección (con xG y sin xG por separado, mínimo 8 partidos) y se resta antes de buscar valor.
  // Jugadores: el margen de los mercados de una sola cara no se puede quitar con precisión, así que se mide la
  // desviación media modelo − mercado por tipo de mercado («jug|PSOT») sobre todos los jugadores con cuota
  // (mínimo 15). Así solo cuenta como valor lo que se aparta del patrón general, no un margen mal supuesto.
  const gaps = new Map<string, number[]>();
  const keyOf = (s: MarketSelection, m: MatchModel) => (s.group === 'jugadores' ? `jug|${s.id.split(':')[0]}` : `${m.usesXg ? 'xg' : 'goles'}|${s.id}`);
  for (const { m, fairMap, refQuote } of pending)
    for (const s of m.selections) {
      if (s.group === 'jugadores') {
        const q = refQuote(s.id);
        // Solo titulares probables: las casas tasan a los suplentes casi como titulares y desviarían la calibración
        if (s.dataGaps.some((g) => g.startsWith('Titularidad incierta') || g === 'Titularidad desconocida')) continue;
        // En escala logit: un desplazamiento común no infla las probabilidades pequeñas (defensas, líneas altas)
        if (q) gaps.set(keyOf(s, m), [...(gaps.get(keyOf(s, m)) ?? []), logit(s.prob) - logit(impliedProb(q.price) / (1 + ASSUMED_PLAYER_MARGIN))]);
        continue;
      }
      const f = fairMap.get(s.id);
      if (f) gaps.set(keyOf(s, m), [...(gaps.get(keyOf(s, m)) ?? []), s.prob - f.fair]);
    }
  const bias = new Map<string, number>();
  for (const [k, v] of gaps) if (v.length >= (k.startsWith('jug|') ? 12 : 8)) bias.set(k, v.reduce((a, b) => a + b, 0) / v.length);

  for (const { m, quote, refQuote, fairMap } of pending) {
    const list: EvaluatedSelection[] = [];
    for (const s0 of m.selections) {
      const b = bias.get(keyOf(s0, m)) ?? 0;
      if (s0.group === 'jugadores') {
        const p = Math.abs(b) >= 0.05 ? clamp(1 / (1 + Math.exp(-(logit(s0.prob) - b))), 0.005, 0.99) : s0.prob;
        const s = p !== s0.prob ? { ...s0, prob: p, rawProb: s0.prob, biasAdj: s0.prob - p, basis: `${s0.basis} · calibrado con el nivel medio del mercado en este tipo de apuesta (${(s0.prob * 100).toFixed(0)} % → ${(p * 100).toFixed(0)} %)` } : s0;
        const ev = evaluateSelection(s, m, ds, quote(s.id), fairMap.get(s.id), refQuote(s.id));
        list.push(ev);
        selections.push(ev);
        continue;
      }
      const s = Math.abs(b) >= 0.01
        ? { ...s0, prob: clamp(s0.prob - b, 0.01, 0.99), rawProb: s0.prob, biasAdj: b, basis: `${s0.basis} · corrección de sesgo sistemático ${b > 0 ? '−' : '+'}${Math.abs(b * 100).toFixed(1)} pp` }
        : s0;
      const ev = evaluateSelection(s, m, ds, quote(s.id), fairMap.get(s.id), refQuote(s.id));
      list.push(ev);
      selections.push(ev);
    }
    byFixture[m.fixture.id] = list;
  }
  return { models, selections, byFixture, regression: reg, leagueAvg: avgs, bias: Object.fromEntries(bias), computedAt: new Date().toISOString() };
}

function evaluateSelection(
  s: MarketSelection, m: MatchModel, ds: Dataset, q: OddsQuote | undefined,
  fairInfo: { fair: number; margin: number; method: string } | undefined,
  refQ?: OddsQuote,
): EvaluatedSelection {
  // Apertura y movimiento: se miden en la casa de referencia (las demás no tienen historial)
  const mq = refQ ?? q;
  const fx = m.fixture;
  const ht = ds.teams[fx.homeId];
  const at = ds.teams[fx.awayId];
  const player = s.playerId ? ds.players.find((p) => p.id === s.playerId) : undefined;
  // ---------- Mercado ----------
  let fair = fairInfo?.fair;
  let fairMethod = fairInfo?.method;
  const implied = q ? impliedProb(q.price) : undefined;
  if (q && fair === undefined && implied !== undefined) {
    const mgA = s.group === 'jugadores' ? ASSUMED_PLAYER_MARGIN : ASSUMED_PROP_MARGIN;
    fair = implied / (1 + mgA);
    fairMethod = `Mercado de una sola cara: margen supuesto ${Math.round(mgA * 100)} % (no eliminable con precisión)`;
  }
  // ---------- Calidad de datos y mezcla modelo/mercado ----------
  const dataQ = (m.usesXg ? 1 : 0.55) * clamp(m.sampleSize / 10, 0.3, 1) * (s.dataGaps.length ? 0.75 : 1);
  // Con cuota de mercado, manda el mercado. Medido en 4.533 partidos (2023-2026): cualquier peso del modelo empeora el
  // pronóstico y, cuando el modelo daba 20 puntos más que el mercado, acertaba el mercado (67 % modelo, 42 % mercado,
  // 41 % real). Con xG (416 partidos de 2026/27) ayuda algo en goles y nada en el resultado: se deja un peso pequeño.
  const modelWeight = fair !== undefined ? (m.usesXg ? 0.05 + 0.05 * dataQ : 0.05) : 1;
  const estimated = fair !== undefined ? modelWeight * s.prob + (1 - modelWeight) * fair : s.prob;
  const ev = q ? expectedValue(estimated, q.price) : undefined;
  const edge = implied !== undefined ? estimated - implied : undefined;

  // ---------- Argumentos ----------
  const { pros, cons, risks, stat } = buildArguments(s, m, ds);
  const tact = tacticalNotesForSelection(s, m, ds);
  if (tact.pro) pros.push({ text: tact.pro });
  if (tact.con) cons.push({ text: tact.con });
  if (mq?.openingPrice) {
    const mv = (mq.price - mq.openingPrice) / mq.openingPrice;
    if (mv < -0.05) pros.push({ text: `La cuota de referencia ha bajado de ${mq.openingPrice.toFixed(2)} a ${mq.price.toFixed(2)}: el mercado se mueve en la misma dirección.` });
    if (mv > 0.05) cons.push({ text: `La cuota de referencia ha subido de ${mq.openingPrice.toFixed(2)} a ${mq.price.toFixed(2)}: el mercado se aleja de esta selección.`, strong: mv > 0.12 });
  }
  if (fair !== undefined && Math.abs(s.prob - fair) > 0.12)
    cons.push({ text: `El modelo (${(s.prob * 100).toFixed(0)} %) discrepa mucho del mercado sin margen (${(fair * 100).toFixed(0)} %). Las grandes discrepancias suelen indicar información que el modelo no ve.`, strong: true });
  for (const g of s.dataGaps) cons.push({ text: `Información insuficiente: ${g}.`, strong: g.startsWith('Titularidad') });
  if (!cons.length) cons.push({ text: 'Varianza inherente: incluso con ventaja estadística, una selección individual puede fallar.' });

  // ---------- Confianza ----------
  const lu = fx.lineups;
  const luStatus = !lu ? 'sin_datos' : lu.home.status === 'confirmada' && lu.away.status === 'confirmada' ? 'confirmada' : lu.home.status === 'sin_datos' && lu.away.status === 'sin_datos' ? 'sin_datos' : 'probable';
  const fresh = ds.mode === 'demo' ? 1 : freshness(q?.fetchedAt ?? ds.generatedAt);
  const H = -[m.probs.H, m.probs.D, m.probs.A].reduce((a, p) => a + (p > 0 ? p * Math.log(p) : 0), 0) / Math.log(3);
  let consistency = 1 - Math.abs(m.probs.H - m.mc.pH) * 5;
  if (s.family === 'OU:2.5') consistency = 1 - Math.abs((m.home.over25Rate + m.away.over25Rate) / 2 - (s.id.endsWith('O') ? s.prob : 1 - s.prob)) * 1.5;
  if (s.family === 'BTTS') consistency = 1 - Math.abs((m.home.bttsRate + m.away.bttsRate) / 2 - (s.id.endsWith('Y') ? s.prob : 1 - s.prob)) * 1.5;
  const factors = [
    { label: 'Calidad de los datos', value: clamp((m.usesXg ? 1 : 0.55) * fresh * (ds.coverage.injuries ? 1 : 0.7), 0, 1), w: 0.15 },
    { label: 'Tamaño de la muestra', value: player ? clamp(player.minutes / 1500, 0, 1) : clamp(m.sampleSize / 10, 0, 1), w: 0.1 },
    { label: 'Consistencia estadística', value: clamp(consistency, 0, 1), w: 0.15 },
    { label: 'Información de alineaciones', value: s.lineupDependent ? (player?.startProb !== undefined || luStatus === 'confirmada' ? (luStatus === 'confirmada' ? 1 : 0.7) : 0.25) : luStatus === 'confirmada' ? 1 : 0.6, w: 0.15 },
    { label: 'Estabilidad del mercado', value: stability(mq), w: 0.1 },
    { label: 'Incertidumbre del encuentro', value: clamp(1.4 - H, 0, 1), w: 0.1 },
    { label: 'Acuerdo modelo–mercado', value: fair === undefined ? 0.5 : Math.abs(s.prob - fair) > 0.12 ? 0.3 : Math.abs(s.prob - fair) > 0.07 ? 0.7 : 1, w: 0.1 },
    // Algunos mercados son intrínsecamente menos predecibles (tarjetas, córneres, props)
    { label: 'Fiabilidad del tipo de mercado', value: MARKET_RELIABILITY[s.group] * (/^(1H|2H|H1|H1DC|T1H)\b/.test(s.family) ? 0.85 : 1), w: 0.15 },
  ];
  const score = Math.round(factors.reduce((a, f) => a + f.value * f.w, 0) * 100);

  // ---------- Control de calidad (10 comprobaciones) ----------
  const tacticsAvailable = !!(ht?.tactics && at?.tactics);
  const strongCons = cons.filter((c) => c.strong);
  const checks: QualityCheck[] = [
    { id: 1, label: '¿Los datos son actuales?', critical: true, pass: ds.mode === 'demo' ? true : fresh >= 0.8, detail: ds.mode === 'demo' ? 'Datos FICTICIOS de demostración (no aptos para apostar).' : `Última consulta: ${new Date(q?.fetchedAt ?? ds.generatedAt).toLocaleString('es-ES')}` },
    { id: 2, label: '¿Muestra suficiente?', critical: true, pass: player ? player.minutes >= 900 : m.sampleSize >= 8, detail: player ? `${player.minutes} minutos jugados (mínimo 900).` : `${m.sampleSize} partidos recientes por equipo (mínimo 8).` },
    { id: 3, label: '¿Lesiones comprobadas?', critical: true, pass: ds.coverage.injuries, detail: ds.coverage.injuries ? 'Fuente de lesiones/sanciones consultada.' : 'No hay fuente de lesiones conectada.' },
    { id: 4, label: '¿Titularidad probable conocida?', critical: !!s.lineupDependent, pass: s.lineupDependent ? !s.dataGaps.includes('Titularidad desconocida') : luStatus !== 'sin_datos', detail: s.lineupDependent ? (s.dataGaps.includes('Titularidad desconocida') ? 'Titularidad del jugador desconocida.' : `Titularidad estimada (${luStatus}).`) : `Alineaciones: ${luStatus.replace('_', ' ')}.` },
    { id: 5, label: '¿Explicación futbolística?', critical: false, pass: tacticsAvailable || pros.length >= 2, detail: tacticsAvailable ? 'Perfil táctico de ambos equipos disponible.' : pros.length >= 2 ? 'Justificación basada en forma/contexto (sin perfil táctico).' : 'Sin argumentos futbolísticos suficientes.' },
    { id: 6, label: '¿Probabilidad razonable?', critical: true, pass: fair === undefined ? null : Math.abs(s.prob - fair) <= 0.12, detail: fair === undefined ? 'Sin cuota de referencia para contrastar.' : `Modelo ${(s.prob * 100).toFixed(1)} % vs mercado sin margen ${(fair * 100).toFixed(1)} %.` },
    { id: 7, label: '¿La cuota compensa el riesgo?', critical: false, pass: ev === undefined ? null : ev > MIN_EV, detail: ev === undefined ? 'Sin cuota disponible.' : `Valor esperado ${(ev * 100).toFixed(1)} % (umbral +${MIN_EV * 100} %).` },
    { id: 8, label: '¿Correlación relevante?', critical: false, pass: null, detail: 'Se evalúa al combinar selecciones (constructor de combinadas).' },
    { id: 9, label: '¿Argumentos importantes en contra?', critical: false, pass: strongCons.length === 0, detail: strongCons.length ? strongCons.map((c) => c.text).join(' ') : 'Sin contraargumentos de peso detectados.' },
    { id: 10, label: '¿Sigue teniendo sentido con la información disponible?', critical: false, pass: s.dataGaps.length === 0, detail: s.dataGaps.length ? `Lagunas: ${s.dataGaps.join(', ')}.` : 'Sin lagunas de información detectadas.' },
  ];
  let level = score >= 85 ? 3 : score >= 70 ? 2 : score >= 52 ? 1 : 0;
  const criticalFails = checks.filter((c) => c.critical && c.pass === false);
  level -= criticalFails.length;
  level -= checks.filter((c) => !c.critical && c.pass === false && c.id !== 7).length >= 2 ? 1 : 0;
  if (s.lineupDependent && s.dataGaps.includes('Titularidad desconocida')) level = Math.min(level, 0);
  // Titularidad incierta: como mucho confianza baja (nunca se recomienda)
  if (s.lineupDependent && s.dataGaps.some((g) => g.startsWith('Titularidad incierta'))) level = Math.min(level, 1);
  // Sin xG el modelo se basa solo en goles (mucho ruido): la confianza máxima es media
  if (!m.usesXg) level = Math.min(level, 2);
  const confidence = CONF_ORDER[clamp(level, 0, 3)];

  // Ligas secundarias: sus partidos solo sirven para completar combinadas, nunca salen como value bet
  const secondary = !!COMPETITIONS[fx.competition]?.secondary;
  const isValue = !secondary && ev !== undefined && ev > MIN_EV;
  const recommended = isValue && (confidence === 'Alta' || confidence === 'Media');
  let discardReason: string | undefined = secondary ? 'Liga secundaria: este partido solo se usa para completar combinadas.' : undefined;
  if (isValue && !recommended) {
    const softFails = checks.filter((c) => !c.critical && c.pass === false && c.id !== 7).map((c) => c.label.replace(/[\u00bf?]/g, '').toLowerCase());
    const why = [
      ...criticalFails.map((c) => c.label.replace(/[\u00bf?]/g, '')),
      ...(!m.usesXg && score >= 85 ? ['sin xG la confianza máxima es media'] : []),
      ...(softFails.length >= 2 ? softFails : []),
    ];
    discardReason = criticalFails.length
      ? `Falla control crítico: ${why.join('; ')}`
      : `Confianza ${confidence.toLowerCase()} (${score}/100)${why.length ? `: ${why.join('; ')}` : ''}`;
  }

  const comp = COMPETITIONS[fx.competition];
  return {
    ...s,
    fixtureId: fx.id,
    fixtureLabel: `${ht?.name} vs ${at?.name}`,
    competition: fx.competition,
    kickoff: fx.kickoff,
    odds: q?.price, bookmaker: q?.bookmaker, oddsFetchedAt: q?.fetchedAt, openingPrice: mq?.openingPrice, oddsVerification: q?.verification,
    implied, fair, fairMethod, margin: fairInfo?.margin,
    modelWeight, estimated, ev, edge,
    confidence, confidenceScore: score, confidenceFactors: factors.map(({ label, value }) => ({ label, value })),
    checks, pros, cons, risks,
    rationaleStat: `${stat} Base del cálculo: ${s.basis}. Media de la competición (${comp.short}): ${comp.avgGoals} goles/partido.`,
    rationaleTactic: tact.text,
    isValue, recommended, discardReason,
  };
}

/** Estabilidad: movimiento entre la primera cuota observada y la actual. Sin historial suficiente (< 6 h) → desconocida. */
function stability(q?: OddsQuote): number {
  if (!q) return 0.4;
  if (!q.openingPrice || !q.openingAt || new Date(q.fetchedAt).getTime() - new Date(q.openingAt).getTime() < 6 * 3600e3) return 0.65;
  const mv = Math.abs(q.price - q.openingPrice) / q.openingPrice;
  return mv < 0.03 ? 1 : mv < 0.08 ? 0.75 : 0.5;
}

function freshness(iso: string): number {
  const h = (Date.now() - new Date(iso).getTime()) / 3.6e6;
  return h < 6 ? 1 : h < 24 ? 0.85 : h < 72 ? 0.6 : 0.3;
}

const f2 = (x?: number) => (x === undefined ? '—' : x.toFixed(2));

function buildArguments(s: MarketSelection, m: MatchModel, ds: Dataset) {
  const pros: Argument[] = [];
  const cons: Argument[] = [];
  const risks: string[] = [];
  const fx = m.fixture;
  const ht = ds.teams[fx.homeId];
  const at = ds.teams[fx.awayId];
  const H = m.home, A = m.away;
  const fmtForm = (r: typeof H) => `${r.form5.w}V-${r.form5.d}E-${r.form5.l}D en los últimos 5`;
  const xgLine = (r: typeof H, name: string) =>
    r.xgFor !== undefined ? `${name}: xG ${f2(r.xgFor)} / xGA ${f2(r.xgAgainst)} por partido (dif. ${f2((r.xgFor ?? 0) - (r.xgAgainst ?? 0))})` : `${name}: ${f2(r.goalsFor)} goles a favor / ${f2(r.goalsAgainst)} en contra por partido`;
  let stat = `${xgLine(H, ht.short)}. ${xgLine(A, at.short)}. λ ajustada ${m.lambdaH.toFixed(2)}–${m.lambdaA.toFixed(2)}.`;
  const side = s.id === 'DC:X2' || s.id === 'H1DC:X2' || s.id === 'WEH:H:N' ? 'A' : s.id === 'WEH:A:N' ? 'H' : s.id.includes(':H') || s.id.endsWith(':F') ? 'H' : s.id.includes(':A') ? 'A' : undefined;
  const homeAbs = ds.availability.filter((a) => a.teamId === fx.homeId && a.type !== 'recuperado' && a.impactAttack + a.impactDefence >= 0.05);
  const awayAbs = ds.availability.filter((a) => a.teamId === fx.awayId && a.type !== 'recuperado' && a.impactAttack + a.impactDefence >= 0.05);

  switch (s.group) {
    case 'resultado': {
      const isDraw = s.id === '1X2:D' || s.id === 'H1:D';
      const me = side === 'A' ? A : H, them = side === 'A' ? H : A;
      const meT = side === 'A' ? at : ht, themT = side === 'A' ? ht : at;
      if (isDraw) {
        if (Math.abs(m.lambdaH - m.lambdaA) < 0.25) pros.push({ text: `Fuerzas muy parejas (λ ${m.lambdaH.toFixed(2)} vs ${m.lambdaA.toFixed(2)}).` });
        if (m.lambdaH + m.lambdaA < 2.3) pros.push({ text: 'Partido de pocos goles esperados: el empate gana peso.' });
        cons.push({ text: 'El empate es el resultado más difícil de modelizar y el mercado lo valora con mucha eficiencia.' });
      } else {
        const xgd = (me.xgFor ?? me.goalsFor) - (me.xgAgainst ?? me.goalsAgainst);
        if (xgd > 0.3) pros.push({ text: `${meT.short} genera más de lo que concede (diferencia ${xgd.toFixed(2)} por partido).` });
        else cons.push({ text: `${meT.short} no domina claramente sus partidos (diferencia ${xgd.toFixed(2)} por partido).` });
        if (me.form5.pts >= 10) pros.push({ text: `${meT.short} en buena forma: ${fmtForm(me)}.` });
        if (me.form5.pts <= 5) cons.push({ text: `${meT.short} en mala forma: ${fmtForm(me)}.` });
        if (them.form5.pts >= 10) cons.push({ text: `${themT.short} llega en buena forma: ${fmtForm(them)}.` });
        const myAbs = side === 'A' ? awayAbs : homeAbs, theirAbs = side === 'A' ? homeAbs : awayAbs;
        if (theirAbs.length) pros.push({ text: `Bajas relevantes del rival: ${theirAbs.map((a) => a.playerName).join(', ')}.` });
        if (myAbs.length) cons.push({ text: `Bajas propias: ${myAbs.map((a) => a.playerName).join(', ')}.`, strong: myAbs.some((a) => a.impactAttack >= 0.12) });
        if (m.probs.D > 0.28 && !s.id.startsWith('DC') && !s.id.startsWith('DNB') && !/^(H1|WEH|AH:1\.5)/.test(s.id)) cons.push({ text: `Probabilidad de empate alta (${(m.probs.D * 100).toFixed(0)} %).` });
        if (me.finishingDelta !== undefined && me.finishingDelta > 0.35) cons.push({ text: `${meT.short} marca ${me.finishingDelta.toFixed(2)} goles/partido por encima de su xG: probable regresión a la media.` });
      }
      risks.push('Un gol temprano o una expulsión alteran completamente el guion del partido.');
      break;
    }
    case 'goles': {
      const over = s.id.endsWith(':O') || s.id === 'BTTS:Y';
      const tot = m.lambdaH + m.lambdaA;
      const o25 = (H.over25Rate + A.over25Rate) / 2;
      if (over) {
        if (tot > 2.8) pros.push({ text: `Goles esperados altos: ${tot.toFixed(2)} en total.` });
        if (o25 >= 0.6) pros.push({ text: `Over 2.5 en el ${(o25 * 100).toFixed(0)} % de sus partidos recientes.` });
        if (homeAbs.some((a) => a.impactDefence > 0.05) || awayAbs.some((a) => a.impactDefence > 0.05)) pros.push({ text: 'Bajas defensivas relevantes que aumentan los goles esperados.' });
        if (tot < 2.4) cons.push({ text: `Goles esperados moderados (${tot.toFixed(2)}).` });
        if ((H.finishingDelta ?? 0) + (A.finishingDelta ?? 0) > 0.5) cons.push({ text: 'Ambos equipos están marcando por encima de su xG: riesgo de regresión.' });
        if (s.id === 'BTTS:Y' && (H.cleanSheetRate > 0.4 || A.cleanSheetRate > 0.4)) cons.push({ text: `Porterías a cero frecuentes (${(H.cleanSheetRate * 100).toFixed(0)} % / ${(A.cleanSheetRate * 100).toFixed(0)} %).` });
      } else {
        if (tot < 2.5) pros.push({ text: `Goles esperados contenidos: ${tot.toFixed(2)}.` });
        if (o25 <= 0.4) pros.push({ text: `Solo un ${(o25 * 100).toFixed(0)} % de Over 2.5 en sus partidos recientes.` });
        if (tot > 2.9) cons.push({ text: `Goles esperados altos (${tot.toFixed(2)}).` });
        cons.push({ text: 'Un gol temprano obliga a abrir el partido y castiga los mercados de pocos goles.' });
      }
      risks.push('Los mercados de goles son muy sensibles a penaltis y expulsiones.');
      break;
    }
    case 'corneres': {
      stat = `Córneres a favor/en contra: ${ht.short} ${f2(H.cornersFor)}/${f2(H.cornersAgainst)}, ${at.short} ${f2(A.cornersFor)}/${f2(A.cornersAgainst)}. Media esperada ${m.corners ? (m.corners.muH + m.corners.muA).toFixed(1) : '—'}.`;
      if (m.corners && (m.corners.muH + m.corners.muA) > 10.5 && s.id.endsWith(':O')) pros.push({ text: 'Ambos equipos generan muchos córneres.' });
      cons.push({ text: 'Los córneres tienen mucha varianza (se modelan con binomial negativa por sobredispersión).' });
      risks.push('El marcador condiciona los córneres: el equipo que va perdiendo acumula saques de esquina.');
      break;
    }
    case 'tiros': {
      stat = `Tiros a favor/en contra por partido: ${ht.short} ${f2(H.shots)}/${f2(H.shotsAgainst)}, ${at.short} ${f2(A.shots)}/${f2(A.shotsAgainst)}. Media esperada ${m.shots ? (m.shots.muH + m.shots.muA).toFixed(1) : '—'}.`;
      const t = (H.shots ?? 0) + (H.shotsAgainst ?? 0) + (A.shots ?? 0) + (A.shotsAgainst ?? 0);
      if (t / 2 > 27 && s.id.endsWith(':O')) pros.push({ text: 'Los partidos de ambos equipos suelen tener muchos tiros.' });
      if (t / 2 < 23 && s.id.endsWith(':U')) pros.push({ text: 'Los partidos de ambos equipos suelen tener pocos tiros.' });
      cons.push({ text: 'El recuento de tiros puede variar en uno o dos según quién lo haga: comprueba la línea.' });
      risks.push('El marcador condiciona los tiros: el equipo que pierde dispara más y el que gana, menos.');
      break;
    }
    case 'tarjetas': {
      stat = `Amarillas por partido: ${ht.short} ${f2(H.yellow)}, ${at.short} ${f2(A.yellow)}. Faltas: ${f2(H.fouls)} / ${f2(A.fouls)}. ${fx.referee ? `Árbitro: ${fx.referee.name}${fx.referee.yellowPerGame ? ` (${fx.referee.yellowPerGame.toFixed(1)} amarillas/partido)` : ''}.` : 'Árbitro no confirmado.'}`;
      if (fx.referee?.yellowPerGame && fx.referee.yellowPerGame > COMPETITIONS[fx.competition].avgYellow && s.id.endsWith(':O')) pros.push({ text: 'Árbitro por encima de la media en amonestaciones.' });
      if (!fx.referee) cons.push({ text: 'Árbitro desconocido: es el factor individual más importante en tarjetas.', strong: true });
      risks.push('Criterio arbitral muy variable; las tarjetas a jugadores en el banquillo no siempre cuentan.');
      break;
    }
    case 'jugadores': {
      const p = ds.players.find((x) => x.id === s.playerId);
      if (p) {
        stat = `${p.name}: ${p.goals} goles${p.xg !== undefined ? ` (xG ${p.xg.toFixed(1)})` : ''}, ${p.assists} asistencias${p.xa !== undefined ? ` (xA ${p.xa.toFixed(1)})` : ''}, ${p.shots ?? '—'} tiros, ${p.sot ?? '—'} a puerta en ${p.minutes} minutos.`;
        if (p.startProb !== undefined && p.startProb >= 0.85) pros.push({ text: `Titularidad muy probable (${Math.round(p.startProb * 100)} %).` });
        if (p.startProb !== undefined && p.startProb < 0.7) cons.push({ text: `Titularidad incierta (${Math.round(p.startProb * 100)} %).`, strong: true });
        const opp = p.teamId === fx.homeId ? A : H;
        if (opp.defenceIdx > 1.15) pros.push({ text: `Rival permisivo: concede ${((opp.defenceIdx - 1) * 100).toFixed(0)} % más que la media.` });
        if (opp.defenceIdx < 0.85) cons.push({ text: `Rival sólido: concede ${((1 - opp.defenceIdx) * 100).toFixed(0)} % menos que la media.` });
        if (p.penaltyTaker) pros.push({ text: 'Lanzador de penaltis.' });
        risks.push('Riesgo de sustitución temprana o cambio táctico que reduzca sus minutos.');
      }
      break;
    }
  }
  return { pros, cons, risks, stat };
}

export function bestByConfidence(a: EvaluatedSelection, b: EvaluatedSelection) {
  return CONF_ORDER.indexOf(b.confidence) - CONF_ORDER.indexOf(a.confidence) || (b.ev ?? -1) - (a.ev ?? -1);
}

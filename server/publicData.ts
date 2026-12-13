// public.json: los datos de la página pública, ya calculados (la página no tiene que analizar nada y carga rápido).
// Solo información útil para quien apuesta: partidos de hoy y mañana con probabilidades y motivos sencillos,
// cuotas orientativas de varias casas, bajas y alineaciones, y la cartera diaria con sus resultados.
import { analyze, ALLOWED_BOOKS, bookFor, type Analysis, type EvaluatedSelection } from '../src/lib/evaluate';
import { localDay } from '../src/lib/combos';
import { DAILY_LOCK_HOUR, DAILY_STAKE_COMBO, DAILY_STAKE_SIMPLE, slotLabel, inTracking, TRACKING_START, countsInBalance } from '../src/lib/daily';
import { profitOf } from '../src/lib/tracking';
import { COMPETITIONS, isSecondary, type Availability, type DailyDay, type Dataset, type Fixture, type HistoryEntry, type Lineup, type Team } from '../src/types';
import type { AdminBet, AdminData, Form, Outcome, PubAbsence, PubBet, PubLineup, PubMatch, PubTeam, PublicData, Tier } from '../src/public/data';

const pct = (p: number) => `${Math.round(p * 100)} %`;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function form(t: Team): Form[] {
  return [...(t.recent ?? [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).reverse()
    .map((m) => (m.gf > m.ga ? 'V' : m.gf === m.ga ? 'E' : 'D'));
}
const pubTeam = (t: Team | undefined, id: string): PubTeam =>
  ({ name: t?.name ?? id, short: t?.short ?? t?.name ?? id, crest: t?.crest, rank: t?.rank, form: t ? form(t) : [] });

function absences(ds: Dataset, teamId: string): PubAbsence[] {
  const why: Record<Availability['type'], string> = { lesion: 'Lesión', sancion: 'Sanción', duda: 'Duda', recuperado: '', rotacion: '' };
  return ds.availability
    .filter((a) => a.teamId === teamId && a.status !== 'no_verificado' && (a.type === 'lesion' || a.type === 'sancion' || a.type === 'duda'))
    .sort((a, b) => b.impactAttack + b.impactDefence - (a.impactAttack + a.impactDefence))
    .slice(0, 8)
    .map((a) => ({ name: a.playerName, status: a.status === 'duda' || a.type === 'duda' ? 'duda' : 'baja', why: why[a.type] }));
}

function lineup(l?: Lineup): PubLineup | undefined {
  if (!l || l.status === 'sin_datos' || !l.starters.length) return undefined;
  return { formation: l.formation, confirmed: l.status === 'confirmada', players: l.starters.slice(0, 11) };
}

/** Cuotas 1X2 más recientes de las casas permitidas (Winamax agrupa su web francesa y alemana). */
function books(ds: Dataset, fx: Fixture): PubMatch['books'] {
  const by = new Map<string, { at: string; H?: number; D?: number; A?: number }>();
  for (const q of ds.odds) {
    if (q.fixtureId !== fx.id || !q.selectionId.startsWith('1X2:')) continue;
    const name = /winamax/i.test(q.bookmaker) ? 'Winamax' : q.bookmaker;
    if (!ALLOWED_BOOKS.includes(name)) continue;
    const k = q.selectionId.slice(4) as Outcome;
    const cur = by.get(name) ?? { at: '' };
    if (cur[k] === undefined || q.fetchedAt >= cur.at) { cur[k] = q.price; cur.at = q.fetchedAt > cur.at ? q.fetchedAt : cur.at; }
    by.set(name, cur);
  }
  return [...by.entries()].map(([name, v]) => ({ name, H: v.H, D: v.D, A: v.A })).filter((b) => b.H && b.A);
}

/** Goles esperados con un decimal, redondeados una sola vez: «Nuestra lectura» y «Goles» enseñan el mismo número. */
const xg1 = (x: number) => Number(x.toFixed(1));

/** Lectura del partido y motivos en lenguaje sencillo (sin jerga). */
function readMatch(ds: Dataset, an: Analysis, fx: Fixture, probs: Record<Outcome, number> | undefined, home: PubTeam, away: PubTeam,
  abs: { home: PubAbsence[]; away: PubAbsence[] }): PubMatch['read'] {
  if (!probs) return { text: 'Aún no hay datos suficientes para valorar este partido.', reasons: [] };
  const fav: Outcome = probs.H >= probs.A ? 'H' : 'A';
  const pFav = probs[fav];
  const favT = fav === 'H' ? home : away;
  const othT = fav === 'H' ? away : home;
  const text = probs.D > Math.max(probs.H, probs.A)
    ? `Partido muy igualado: el empate es el resultado más probable (${pct(probs.D)}).`
    : pFav >= 0.6 ? `${favT.name} es favorito claro: gana aproximadamente ${Math.round(pFav * 10)} de cada 10 veces.`
    : pFav >= 0.45 ? `${favT.name} parte con ventaja (${pct(pFav)}), pero no es un partido fácil.`
    : `Partido abierto: ningún equipo pasa del 45 % (${home.short} ${pct(probs.H)} · empate ${pct(probs.D)} · ${away.short} ${pct(probs.A)}).`;
  const reasons: string[] = [];
  const wins = (f: Form[]) => f.filter((x) => x === 'V').length;
  if (favT.form.length >= 4 && othT.form.length >= 4 && wins(favT.form) - wins(othT.form) >= 2)
    reasons.push(`Llega mejor: ${favT.short} ha ganado ${wins(favT.form)} de sus últimos ${favT.form.length} partidos; ${othT.short}, ${wins(othT.form)}.`);
  else if (favT.form.length >= 4 && wins(favT.form) >= 4) reasons.push(`${favT.short} está en buena racha: ${wins(favT.form)} victorias en sus últimos ${favT.form.length} partidos.`);
  if (fav === 'H' && pFav >= 0.45) reasons.push(`Juega en casa.`);
  const th = ds.teams[fx.homeId], ta = ds.teams[fx.awayId];
  if (th?.rank && ta?.rank && th.leagueId === ta.leagueId && fx.competition === th.leagueId && Math.abs(th.rank - ta.rank) >= 5)
    reasons.push(`En la liga, ${home.short} va ${th.rank}.º y ${away.short} ${ta.rank}.º.`);
  const othAbs = (fav === 'H' ? abs.away : abs.home).filter((a) => a.status === 'baja');
  const favAbs = (fav === 'H' ? abs.home : abs.away).filter((a) => a.status === 'baja');
  if (othAbs.length >= 2 && othAbs.length > favAbs.length) reasons.push(`${othT.short} tiene ${othAbs.length} bajas (${othAbs.slice(0, 3).map((a) => a.name).join(', ')}${othAbs.length > 3 ? '…' : ''}).`);
  if (favAbs.length >= 3) reasons.push(`Ojo: ${favT.short} tiene ${favAbs.length} bajas.`);
  const m = an.models[fx.id];
  if (m) reasons.push(`Goles esperados: ${home.short} ${xg1(m.lambdaH).toFixed(1).replace('.', ',')} · ${away.short} ${xg1(m.lambdaA).toFixed(1).replace('.', ',')}.`);
  const s = an.byFixture[fx.id]?.find((x) => x.id === `1X2:${fav}`);
  if (s?.fair !== undefined && Math.abs(s.fair - s.prob) <= 0.06) reasons.push(`Las casas de apuestas y nuestro modelo coinciden en el favorito.`);
  else if (s?.fair !== undefined && Math.abs(s.fair - s.prob) > 0.12) reasons.push(`Las casas y nuestro modelo no coinciden del todo: más incertidumbre de lo normal.`);
  return { favorite: probs.D > Math.max(probs.H, probs.A) ? 'D' : fav, text, reasons };
}

function pubMatch(ds: Dataset, an: Analysis, fx: Fixture): PubMatch {
  const sels = an.byFixture[fx.id] ?? [];
  const sel = (id: string) => sels.find((s) => s.id === id);
  const m = an.models[fx.id];
  const est = (o: Outcome) => sel(`1X2:${o}`)?.estimated ?? m?.probs[o];
  const raw = { H: est('H'), D: est('D'), A: est('A') };
  let probs: Record<Outcome, number> | undefined;
  if (raw.H !== undefined && raw.D !== undefined && raw.A !== undefined) {
    const t = raw.H + raw.D + raw.A;
    probs = { H: r3(raw.H / t), D: r3(raw.D / t), A: r3(raw.A / t) };
  }
  const home = pubTeam(ds.teams[fx.homeId], fx.homeId);
  const away = pubTeam(ds.teams[fx.awayId], fx.awayId);
  const abs = { home: absences(ds, fx.homeId), away: absences(ds, fx.awayId) };
  const val = sels.filter((s): s is EvaluatedSelection & { odds: number; ev: number } => s.recommended && !!s.odds && s.ev !== undefined && s.group !== 'jugadores')
    .sort((a, b) => b.ev - a.ev)[0];
  return {
    id: fx.id, comp: fx.competition, compName: COMPETITIONS[fx.competition].name, compColor: COMPETITIONS[fx.competition].color,
    kickoff: fx.kickoff, status: fx.status, score: fx.score, home, away, probs,
    books: books(ds, fx),
    goals: m ? { xgHome: xg1(m.lambdaH), xgAway: xg1(m.lambdaA), over25: sel('OU:2.5:O') ? r3(sel('OU:2.5:O')!.estimated) : undefined, btts: sel('BTTS:Y') ? r3(sel('BTTS:Y')!.estimated) : undefined } : undefined,
    read: readMatch(ds, an, fx, probs, home, away, abs),
    value: val ? { label: val.label, market: val.market, odds: val.odds, prob: r3(val.estimated) } : undefined,
    absences: abs,
    lineups: fx.lineups ? { home: lineup(fx.lineups.home), away: lineup(fx.lineups.away) } : undefined,
  };
}

const tierOf = (e: HistoryEntry): Tier =>
  /forzada/i.test(e.comboType ?? '') || /^Forzada/.test(e.daily?.note ?? '') ? 'forzada'
    : /con sentido/i.test(e.comboType ?? '') || /con sentido/.test(e.daily?.note ?? '') ? 'sensata' : 'normal';

function pubBet(e: HistoryEntry): PubBet {
  return {
    day: e.daily!.day, slot: e.daily!.slot, title: slotLabel(e.daily!.slot), kind: e.kind, tier: tierOf(e),
    odds: r2(e.settledOdds ?? e.totalOdds), prob: r3(e.jointProb), result: e.result, why: e.daily?.note,
    // Decimales a la española en las líneas («Más de 2,5 goles»); cuota aproximada marcada
    legs: e.legs.map((l) => ({ match: l.fixtureLabel, comp: COMPETITIONS[l.competition]?.short ?? l.competition, kickoff: l.kickoff, market: l.marketLabel, pick: l.selectionLabel.replace(/(\d)\.5\b/g, '$1,5'), odds: l.odds, prob: r3(l.estimatedProb), result: l.result, score: l.score, ...(l.estOdds ? { est: true } : {}) })),
  };
}

const trackedEntries = (history: HistoryEntry[]) => history.filter((e) => e.daily && !e.demo && inTracking(e.daily.day))
  .sort((a, b) => b.daily!.day.localeCompare(a.daily!.day) || order(a.daily!.slot) - order(b.daily!.slot));

/** Días de apuestas que se publican: los que necesita quien tarda en volver para que se cierren las que apuntó. */
const PUBLIC_DAYS = 90;

/** Seguimiento completo de la web con importes y balance. Solo para el administrador: se publica CIFRADO (export-static.mjs). */
export function buildAdminData(history: HistoryEntry[], generatedAt: string, now = Date.now()): AdminData {
  return {
    generatedAt, today: localDay(new Date(now).toISOString()), trackingSince: TRACKING_START,
    stakes: { simple: DAILY_STAKE_SIMPLE, combo: DAILY_STAKE_COMBO },
    bets: trackedEntries(history).map((e): AdminBet => ({ ...pubBet(e), stake: e.stake, profit: r2(profitOf(e)), counts: countsInBalance(e.daily!.slot) })),
  };
}

export function buildPublicData(ds: Dataset, history: HistoryEntry[], dailyLog: Record<string, DailyDay> = ds.dailyLog ?? {}, now = Date.now()): PublicData {
  const an = analyze(ds, bookFor(ds));
  const today = localDay(new Date(now).toISOString());
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const end = now + 48 * 3600e3;
  const matches = ds.fixtures
    .filter((f) => !isSecondary(f.competition) && f.status !== 'aplazado' && new Date(f.kickoff).getTime() >= start.getTime() && new Date(f.kickoff).getTime() <= end)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
    .map((f) => pubMatch(ds, an, f));
  const since = localDay(new Date(now - PUBLIC_DAYS * 86400e3).toISOString());
  const bets = trackedEntries(history).filter((e) => e.daily!.day >= since).map(pubBet);
  const missing = dailyLog[today]?.missing ?? {};
  return {
    generatedAt: ds.generatedAt, today, pickHour: DAILY_LOCK_HOUR,
    matches, bets,
    missingToday: Object.entries(missing).map(([slot, why]) => ({ title: slotLabel(slot), why })),
  };
}
const SLOT_ORDER = ['simple', 'conservadora', 'equilibrada', 'intermedia', 'arriesgada', 'muy_arriesgada'];
const order = (s: string) => { const i = SLOT_ORDER.indexOf(s); return i < 0 ? 99 : i; };

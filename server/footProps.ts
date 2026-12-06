// Cuotas de jugadores de fútbol (goleador, tiros, tiros a puerta) de The Odds API, cargadas SOLO bajo demanda:
// cuestan 1 crédito por mercado con datos y región (3 mercados = 3 créditos por partido en la región «eu»).
// Se guardan en disco y se incorporan a cada instantánea mientras el partido no se haya jugado.
import { NOT_IN_BEST } from '../src/lib/evaluate';
import { matchesPlayer } from '../src/lib/names';
import type { Fixture, OddsQuote, Player, Team } from '../src/types';
import type { OaEventOdds } from './providers/oddsApi';
import { readJsonFile, writeJsonFile } from './util';

export const FOOT_PROP_MARKETS = ['player_goal_scorer_anytime', 'player_shots_on_target', 'player_shots'];
export const footPropCost = (regions: string) => FOOT_PROP_MARKETS.length * regions.split(',').length;

export type FootPropsStore = Record<string, { fetchedAt: string; eventId: string; data: OaEventOdds }>;
const FILE = 'foot_props.json';
export const readFootProps = () => readJsonFile<FootPropsStore>(FILE, {});
export const writeFootProps = (s: FootPropsStore) => writeJsonFile(FILE, s);

/** ¿Hay estadísticas de jugadores suficientes para modelar los dos equipos de este partido? */
export const fixtureHasPlayers = (fx: Fixture, players: Player[]) =>
  [fx.homeId, fx.awayId].every((t) => players.filter((p) => p.teamId === t && p.minutes > 0).length >= 11);

/** Selección del modelo que corresponde a cada línea de la casa (solo líneas «más de»). */
function selectionFor(market: string, o: { name: string; point?: number }): string | undefined {
  if (market === 'player_goal_scorer_anytime') return o.name === 'Yes' ? 'PG' : undefined;
  if (o.name !== 'Over') return undefined;
  if (market === 'player_shots_on_target') return o.point === 0.5 ? 'PSOT' : o.point === 1.5 ? 'PSOT2' : undefined;
  if (market === 'player_shots') return o.point === 0.5 ? 'PSH1' : o.point === 1.5 ? 'PSH2' : o.point === 2.5 ? 'PSH3' : undefined;
  return undefined;
}

/**
 * Convierte las cuotas guardadas en cotizaciones por selección («PSOT:FPL-123»…). Por mercado se usa una sola casa
 * (la que cubre más jugadores, excluidas las no disponibles en España) para que el margen sea homogéneo.
 * El nombre del jugador se cruza solo con las plantillas de los dos equipos y debe ser inequívoco.
 */
export function footPropQuotes(store: FootPropsStore, fixtures: Fixture[], teams: Record<string, Team>, players: Player[]) {
  const quotes: OddsQuote[] = [];
  let unmatched = 0;
  for (const [fid, st] of Object.entries(store)) {
    const fx = fixtures.find((f) => f.id === fid && f.status === 'programado');
    if (!fx || !teams[fx.homeId] || !teams[fx.awayId]) continue;
    const squad = players.filter((p) => p.teamId === fx.homeId || p.teamId === fx.awayId);
    for (const mk of FOOT_PROP_MARKETS) {
      const books = st.data.bookmakers
        .filter((b) => !NOT_IN_BEST.test(b.title) && !NOT_IN_BEST.test(b.key))
        .map((b) => ({ b, m: b.markets.find((m) => m.key === mk) }))
        .filter((x) => x.m)
        .sort((a, c) => c.m!.outcomes.length - a.m!.outcomes.length);
      const pick = books[0];
      if (!pick) continue;
      for (const o of pick.m!.outcomes) {
        const kind = selectionFor(mk, o);
        if (!kind || !o.description || !(o.price > 1)) continue;
        const cands = squad.filter((p) => matchesPlayer(o.description!, p));
        if (cands.length !== 1) { unmatched++; continue; }
        quotes.push({ fixtureId: fid, selectionId: `${kind}:${cands[0].id}`, price: o.price, bookmaker: pick.b.title, fetchedAt: pick.b.last_update || st.fetchedAt, verification: 'verificado', reference: true });
      }
    }
  }
  // Sin duplicados (misma selección dos veces): se queda la primera
  const seen = new Set<string>();
  return { quotes: quotes.filter((q) => { const k = `${q.fixtureId}|${q.selectionId}`; if (seen.has(k)) return false; seen.add(k); return true; }), unmatched };
}

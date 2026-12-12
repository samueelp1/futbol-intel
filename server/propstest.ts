// Comprobación del cruce de cuotas de jugadores con las plantillas (datos FICTICIOS).
import { footPropQuotes } from './footProps';
import { leaguePlayers, updateLeagueLogs } from './leagueLogs';
import type { Fixture, Player, Team } from '../src/types';
import { bsdAbsence, bsdOuts, bsdPlayer, bsdStatRow, type BsdLineups } from './providers/bsd';
import { opScorers, opShouldRefresh, opToSelections, type OpFixture, type OpMarket } from './providers/oddsPapi';

let fails = 0;
const ok = (c: boolean, m: string) => { if (!c) { fails++; console.error('✗', m); } else console.log('✓', m); };
const src = { name: 'ficticio', fetchedAt: '', verification: 'ficticio' as const };
const pl = (id: string, name: string, teamId: string, aliases?: string[]): Player => ({ id, name, teamId, position: 'FW', apps: 10, minutes: 900, goals: 1, assists: 0, yellow: 0, aliases, source: src });
const teams = { A: { id: 'A', name: 'Ficticio A' }, B: { id: 'B', name: 'Ficticio B' } } as unknown as Record<string, Team>;
const fx = { id: 'F1', homeId: 'A', awayId: 'B', status: 'programado', kickoff: '2026-12-05T15:00:00Z' } as unknown as Fixture;
const players = [pl('P1', 'Juan Ficticio', 'A', ['Juan Ficticio Pérez']), pl('P2', 'Luis Inventado', 'B'), pl('P3', 'Luis Inventado', 'C')];
const out = (name: string, description: string, price: number, point?: number) => ({ name, description, price, point });
const store = {
  F1: {
    fetchedAt: '2026-12-03T10:00:00Z', eventId: 'E',
    data: {
      id: 'E', home_team: 'Ficticio A', away_team: 'Ficticio B', commence_time: fx.kickoff,
      bookmakers: [
        { key: 'casa1', title: 'Casa Uno', last_update: '2026-12-03T10:00:00Z', markets: [
          { key: 'player_goal_scorer_anytime', outcomes: [out('Yes', 'Juan Ficticio', 2.5), out('Yes', 'Nadie Existe', 9)] },
          { key: 'player_shots_on_target', outcomes: [out('Over', 'Luis Inventado', 1.6, 0.5), out('Over', 'Luis Inventado', 4.5, 1.5), out('Under', 'Luis Inventado', 2.2, 0.5)] },
          { key: 'player_shots', outcomes: [out('Over', 'Juan Ficticio', 1.9, 1.5), out('Over', 'Juan Ficticio', 9, 4.5)] },
        ] },
        { key: 'casa.ag', title: 'Casa Offshore', last_update: '2026-12-03T10:00:00Z', markets: [{ key: 'player_goal_scorer_anytime', outcomes: [out('Yes', 'Juan Ficticio', 3), out('Yes', 'Luis Inventado', 4), out('Yes', 'Otro', 5)] }] },
      ],
    },
  },
};
const r = footPropQuotes(store, [fx], teams, players);
const ids = r.quotes.map((q) => q.selectionId).sort();
ok(JSON.stringify(ids) === JSON.stringify(['PG:P1', 'PSH2:P1', 'PSOT2:P2', 'PSOT:P2']), `líneas mapeadas a selecciones del modelo: ${ids.join(', ')}`);
ok(r.quotes.every((q) => q.bookmaker === 'Casa Uno'), 'casas offshore excluidas');
ok(r.unmatched === 1, 'jugador inexistente: no se empareja (y se cuenta)');
ok(footPropQuotes(store, [{ ...fx, status: 'finalizado' } as Fixture], teams, players).quotes.length === 0, 'partido jugado: sus cuotas no se usan');

// ---------- Registro partido a partido por diferencias de jornada (LaLiga / Serie A), datos FICTICIOS ----------
{
  const T = { id: 'A', name: 'Ficticio A', played: 0 } as unknown as Team;
  const teamOf = (n: string) => (n === 'Fict A' ? T : undefined);
  const row = (srcId: string, games: number, starts: number, minutes: number, goals: number, shots: number, sot: number) =>
    ({ srcId, name: srcId, aliases: [], team: 'Fict A', position: 'FW' as const, games, starts, subsOn: games - starts, minutes, goals, assists: 0, yellow: 0, red: 0, shots, sot, fouls: 0, penaltyGoals: 0 });
  const season = (gp: number, rows: ReturnType<typeof row>[]) => ({ rows, teamGames: new Map([['Fict A', gp]]), fetchedAt: '', stale: false });
  const fin = [
    { id: 'M1', at: '2026-11-01T15:00:00Z', homeId: 'A', awayId: 'B' },
    { id: 'M2', at: '2026-11-08T15:00:00Z', homeId: 'C', awayId: 'A' },
  ];
  const store = {};
  // 1) Primera vez: solo se guarda la base (1 partido jugado), sin registro
  let u = updateLeagueLogs('PD', 2026, season(1, [row('X', 1, 1, 90, 0, 2, 1), row('Y', 1, 0, 20, 0, 0, 0), row('Z', 0, 0, 0, 0, 0, 0)]), teamOf, fin, 'a', store, false);
  ok(u.added === 0 && Object.keys(u.st.logs).length === 0, 'primera actualización: solo base, sin registro');
  // 2) La web suma un partido, pero el calendario aún no lo da por terminado: se espera
  u = updateLeagueLogs('PD', 2026, season(2, [row('X', 2, 2, 180, 1, 6, 3), row('Y', 1, 0, 20, 0, 0, 0), row('Z', 1, 0, 15, 0, 1, 0)]), teamOf, fin.slice(0, 1), 'b', store, false);
  ok(u.added === 0 && u.st.teams.A.gp === 1, 'jornada aún no terminada en el calendario: no se toca la base');
  // 3) Con el partido terminado: X (titular, 1 gol, 4 tiros, 2 a puerta) y Z (debut, 15 min) entran; Y no jugó
  u = updateLeagueLogs('PD', 2026, season(2, [row('X', 2, 2, 180, 1, 6, 3), row('Y', 1, 0, 20, 0, 0, 0), row('Z', 1, 0, 15, 0, 1, 0)]), teamOf, fin, 'c', store, false);
  const lx = u.st.logs.X?.[0];
  ok(u.added === 2 && JSON.stringify(lx) === JSON.stringify(['2026-11-08T15:00:00Z', 'C', 0, 90, 1, 1, 0, 0, 4, 2]) && !u.st.logs.Y && u.st.logs.Z?.[0][3] === 15,
    'diferencia de una jornada → registro del partido (rival, fuera, minutos, titular, gol, tiros, a puerta); quien no jugó no entra');
  // 4) La misma jornada otra vez no se duplica; un salto de dos jornadas no se atribuye
  u = updateLeagueLogs('PD', 2026, season(2, [row('X', 2, 2, 180, 1, 6, 3)]), teamOf, fin, 'd', store, false);
  ok(u.added === 0 && u.st.logs.X.length === 1, 'misma jornada: sin duplicados');
  const fin4 = [...fin, { id: 'M3', at: '2026-11-15T15:00:00Z', homeId: 'A', awayId: 'D' }, { id: 'M4', at: '2026-11-22T15:00:00Z', homeId: 'E', awayId: 'A' }];
  u = updateLeagueLogs('PD', 2026, season(4, [row('X', 4, 4, 360, 2, 10, 5)]), teamOf, fin4, 'e', store, false);
  ok(u.added === 0 && u.gaps.length === 1 && u.st.teams.A.gp === 4, 'dos jornadas de golpe: no se atribuyen y se avisa');
  // 5) Titularidad: X titular en la jornada registrada y en las anteriores → alta; Z suplente → baja
  const ps = leaguePlayers('LL', u.st, u.rows, u.gp, { A: T }, { name: 'ficticio', fetchedAt: '', verification: 'ficticio' });
  ok((ps.find((p) => p.id === 'LL-X')?.startProb ?? 0) > 0.9, 'titular fijo → titularidad prevista alta');
}
{
  // OddsPapi: traducción con el catálogo oficial (ejemplos de la documentación) y cuotas reales de la prueba del 10/12
  const cat = new Map<number, OpMarket>([
    [101, { marketId: 101, marketName: 'Full Time Result', marketType: '1x2', period: 'fulltime', handicap: 0, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 101, outcomeName: '1' }, { outcomeId: 102, outcomeName: 'X' }, { outcomeId: 103, outcomeName: '2' }] }],
    [104, { marketId: 104, marketName: 'Both Teams To Score', marketType: 'totals', period: 'fulltime', handicap: 0, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 104, outcomeName: 'Yes' }, { outcomeId: 105, outcomeName: 'No' }] }],
    [106, { marketId: 106, marketName: 'Over Under Full Time', marketType: 'totals', period: 'fulltime', handicap: 0.5, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 106, outcomeName: 'Over' }, { outcomeId: 107, outcomeName: 'Under' }] }],
    [999, { marketId: 999, marketName: 'Over Under 1st Half', marketType: 'totals', period: 'p1', handicap: 0.5, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 998, outcomeName: 'Over' }] }],
    [1060, { marketId: 1060, marketName: 'Asian Handicap', marketType: 'spreads', period: 'fulltime', handicap: -1.5, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 1060, outcomeName: '1' }, { outcomeId: 1061, outcomeName: '2' }] }],
    [10304, { marketId: 10304, marketName: 'Team 1 To Win Either Halves', marketType: 'wineitherh-team1', period: 'fulltime', handicap: 0, playerProp: false, sportId: 10, outcomes: [{ outcomeId: 1, outcomeName: 'Yes' }, { outcomeId: 2, outcomeName: 'No' }] }],
    [10730, { marketId: 10730, marketName: 'Anytime Goal Scorer', marketType: 'players-anytimegoalscorer', period: 'fulltime', handicap: 0, playerProp: true, sportId: 10, outcomes: [{ outcomeId: 10730, outcomeName: 'Yes' }] }],
  ]);
  const pr = (price: number, active = true) => ({ players: { '0': { price, active } } });
  const fx: OpFixture = { fixtureId: 'x', tournamentId: 35, startTime: '2026-12-11T19:30:00Z', participant1Name: 'Hamburger SV', participant2Name: 'Schalke 04', bookmakerOdds: { 'winamax.fr': { markets: {
    101: { outcomes: { 101: pr(2.2), 102: pr(3.4), 103: pr(2.8) } }, 104: { outcomes: { 104: pr(1.5), 105: pr(2) } },
    106: { outcomes: { 106: pr(1.01), 107: pr(10, false) } }, 999: { outcomes: { 998: pr(1.3) } }, 12345: { outcomes: { 1: pr(1.9) } },
    1060: { outcomes: { 1060: pr(4.7), 1061: pr(1.09) } }, 10304: { outcomes: { 1: pr(1.7), 2: pr(1.76) } },
    10730: { outcomes: { 10730: { players: { '9': { price: 2.5, active: true, playerName: 'Suarez, Denis' } as { price: number; active: boolean } } } } },
  } } } };
  const got = Object.fromEntries(opToSelections(fx, cat).map((s) => [s.selectionId, s.price]));
  ok(JSON.stringify(got) === JSON.stringify({ '1X2:H': 2.2, '1X2:D': 3.4, '1X2:A': 2.8, 'BTTS:Y': 1.5, 'BTTS:N': 2, 'OU:0.5:O': 1.01, '1H:0.5:O': 1.3, 'AH:-1.5:H': 4.7, 'AH:-1.5:A': 1.09, 'WEH:H:Y': 1.7, 'WEH:H:N': 1.76 }) && JSON.stringify(opScorers(fx, cat).map((x) => [x.name, x.price])) === '[["Denis Suarez",2.5]]',
    `OddsPapi: 1X2, ambos marcan, goles, 1.ª parte, hándicap y goleadores; fuera opciones inactivas y códigos sin catálogo (${JSON.stringify(got)})`);
  // Presupuesto: 250/mes, 2 consultas por descarga
  const st = (n: number) => ({ requestCount: n, requestLimit: 250 });
  const d1 = opShouldRefresh(new Date('2026-12-11T14:00:00Z'), st(10), '2026-12-11T09:00:00Z');
  const d2 = opShouldRefresh(new Date('2026-12-11T14:00:00Z'), st(10), '2026-12-11T12:30:00Z');
  const d3 = opShouldRefresh(new Date('2026-12-11T14:00:00Z'), st(245), undefined);
  const d4 = opShouldRefresh(new Date('2026-12-11T07:30:00Z'), st(10), '2026-12-11T05:00:00Z');
  ok(d1.refresh && !d2.refresh && !d3.refresh && d4.refresh, `OddsPapi: reparto del presupuesto (${d1.why} / ${d2.why} / ${d3.why} / ${d4.why})`);
}
// BSD: bajas, jugadores convocados que siguen en la lista de bajas, y estadísticas (datos FICTICIOS)
{
  const pl = (id: number) => ({ id, name: `Jugador ${id}` });
  const l = (st: BsdLineups['lineup_status']): BsdLineups => ({
    event_id: 1, lineup_status: st, updated_at: null,
    lineups: { home: { team_id: 1, team_name: 'A', players: [pl(1), pl(2)], substitutes: [pl(3)] }, away: { team_id: 2, team_name: 'B', players: [] } },
    unavailable_players: { home: [{ ...pl(2), status: 'injured', reason: 'Knee Injury' }, { ...pl(3), status: 'injured' }, { ...pl(9), status: 'suspended', reason: 'red_card_suspension' }] },
  });
  ok(bsdOuts(l('confirmed'), 'home').map((o) => o.id).join() === '9' && bsdOuts(l('predicted'), 'home').length === 3 && bsdOuts(l('confirmed'), 'away').length === 0, 'BSD: con el XI oficial, un convocado deja de ser baja');
  const s = bsdAbsence({ id: 1, name: 'x', status: 'suspended', reason: 'yellow_card_accumulation_suspension' }), i = bsdAbsence({ id: 1, name: 'x', status: 'injured', reason: 'Hamstring Injury' }), d = bsdAbsence({ id: 1, name: 'x', status: 'doubtful', reason: '' });
  ok(s.type === 'sancion' && /amarillas/.test(s.detail) && i.type === 'lesion' && /isquio/.test(i.detail) && d.status === 'duda', 'BSD: lesión, sanción y duda');
  const pb = bsdPlayer({ player: { id: 7, name: 'Uno' }, matches: 10, minutes: 620, goals: 4, expected_goals: 3.1, expected_assists: 1.2 }, 'F', 'T', 11, { name: 'ficticio', fetchedAt: '', verification: 'ficticio' });
  ok(pb?.position === 'FW' && pb.starts === 7 && pb.startProb === 0.64 && pb.xg === 3.1 && bsdPlayer({ player: { id: 8, name: 'Dos' }, matches: 0, minutes: 0 }, 'D', 'T', 11, pb.source!) === undefined, 'BSD: jugador con titularidades estimadas por minutos; sin minutos no entra');
  const h = { total_shots: 10, shots_on_target: 3, corner_kicks: 4, xg: { actual: 1.2 } }, a = { total_shots: 5, xg: { actual: 0.4 } };
  const r1 = bsdStatRow(h, a, false), r2 = bsdStatRow(h, a, true);
  ok(r1?.hxg === 1.2 && r1.axg === 0.4 && r1.hc === 4 && r1.ac === undefined && r2?.hxg === undefined && r2?.hs === 10 && bsdStatRow(undefined, a, false) === undefined, 'BSD: estadísticas; el xG estimado no se usa');
}
if (fails) { console.error(`${fails} fallos`); process.exit(1); } else console.log('Cuotas de jugadores y registro por jornadas: todas las comprobaciones OK');

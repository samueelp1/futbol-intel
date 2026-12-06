// Comprobación del cruce de cuotas de jugadores con las plantillas (datos FICTICIOS).
import { footPropQuotes } from './footProps';
import { leaguePlayers, updateLeagueLogs } from './leagueLogs';
import type { Fixture, Player, Team } from '../src/types';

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
if (fails) { console.error(`${fails} fallos`); process.exit(1); } else console.log('Cuotas de jugadores y registro por jornadas: todas las comprobaciones OK');

// Prueba de humo del pipeline en vivo con respuestas simuladas (formato de cada API). No hace llamadas reales.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Directorio temporal aislado: no toca la caché ni el histórico reales
process.env.FBI_STORE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fbi-test-'));
const { buildLiveSnapshot } = await import('./snapshot');
const { analyze } = await import('../src/lib/evaluate');
const now = Date.now();
const iso = (h: number) => new Date(now + h * 3600e3).toISOString();
const T = (id: number, name: string) => ({ id, name, shortName: name.split(' ')[0], tla: name.slice(0, 3).toUpperCase(), crest: '' });
const teams = [T(1, 'Arsenal FC'), T(2, 'Chelsea FC'), T(3, 'Liverpool FC'), T(4, 'Everton FC')];
const finished = [] as unknown[];
let id = 100;
for (let k = 1; k <= 10; k++) for (const [h, a] of [[0, 1], [2, 3], [1, 2], [3, 0]]) finished.push({ id: id++, utcDate: iso(-24 * 4 * k - (h * 3)), status: 'FINISHED', matchday: 20 - k, competition: { code: 'PL', name: 'PL' }, homeTeam: teams[h], awayTeam: teams[a], score: { fullTime: { home: (k + h) % 3, away: (k + a) % 2 }, halfTime: { home: 0, away: 0 } }, referees: [] });
const upcoming = [
  { id: 900, utcDate: iso(0.5), status: 'TIMED', matchday: 21, competition: { code: 'PL', name: 'PL' }, homeTeam: teams[0], awayTeam: teams[1], score: { fullTime: { home: null, away: null }, halfTime: { home: null, away: null } }, referees: [{ name: 'Ref Uno', type: 'REFEREE' }] },
  { id: 901, utcDate: iso(50), status: 'SCHEDULED', matchday: 21, competition: { code: 'PL', name: 'PL' }, homeTeam: teams[2], awayTeam: teams[3], score: { fullTime: { home: null, away: null }, halfTime: { home: null, away: null } } },
];
// Escenario mutable: la 2.ª actualización trae cuota movida, una baja nueva y XI publicados
const world = { round: 1 };
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (input: string | URL) => {
  const u = String(input);
  if (u.includes('football-data.org') && u.includes('/competitions/PL/matches')) return json({ matches: [...finished, ...upcoming] });
  if (u.includes('football-data.org') && u.includes('/standings')) return json({ standings: [{ type: 'TOTAL', table: teams.map((t, i) => ({ position: i + 1, team: t, playedGames: 20, points: 40 - i * 5, goalDifference: 10 - i * 5 })) }] });
  if (u.includes('football-data.org')) return json({ message: 'The resource you are looking for is restricted.' }, 403);
  if (u.includes('api-sports.io/fixtures?date')) return json({ response: [{ fixture: { id: 5001, date: upcoming[0].utcDate, referee: 'Ref Uno', status: { short: 'NS' } }, league: { id: 39, season: 2026 }, teams: { home: { id: 42, name: 'Arsenal' }, away: { id: 49, name: 'Chelsea' } } }], errors: [] });
  if (u.includes('api-sports.io/players/topscorers?league=39')) return json({ response: [{ player: { id: 7, name: 'B. Saka' }, statistics: [{ team: { id: 42, name: 'Arsenal' }, games: { appearences: 14, lineups: 13, minutes: 1150, position: 'Attacker' }, shots: { total: 40, on: 18 }, goals: { total: 8, assists: 5, saves: null, conceded: null }, passes: { key: 30 }, tackles: { total: 10, interceptions: 3 }, duels: { total: 100, won: 50 }, fouls: { committed: 9 }, cards: { yellow: 2, red: 0 }, penalty: { scored: 2, missed: 0 } }] }], errors: [] });
  if (u.includes('api-sports.io/players/topscorers')) return json({ response: [], errors: [] });
  if (u.includes('api-sports.io/injuries')) return json({ response: [{ player: { id: 7, name: 'B. Saka', type: 'Missing Fixture', reason: 'Hamstring Injury' }, team: { id: 42, name: 'Arsenal' }, fixture: { id: 5001, date: upcoming[0].utcDate }, league: { id: 39 } },
    ...(world.round > 1 ? [{ player: { id: 8, name: 'C. Palmer', type: 'Questionable', reason: 'Knock' }, team: { id: 49, name: 'Chelsea' }, fixture: { id: 5001, date: upcoming[0].utcDate }, league: { id: 39 } }] : [])], errors: [] });
  if (u.includes('api-sports.io/fixtures/lineups') && world.round === 1) return json({ response: [], errors: [] });
  if (u.includes('api-sports.io/fixtures/lineups')) return json({ response: [{ team: { id: 42, name: 'Arsenal' }, formation: '4-3-3', startXI: [{ player: { id: 1, name: 'D. Raya', pos: 'G' } }] }, { team: { id: 49, name: 'Chelsea' }, formation: '4-2-3-1', startXI: [{ player: { id: 2, name: 'R. Sanchez', pos: 'G' } }] }], errors: [] });
  if (u.includes('the-odds-api.com') && u.includes('soccer_epl')) return json([{ id: 'e1', commence_time: upcoming[0].utcDate, home_team: 'Arsenal', away_team: 'Chelsea', bookmakers: [
    { key: 'b1', title: 'Pinnacle', last_update: iso(0), markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: world.round > 1 ? 2.2 : 1.9 }, { name: 'Chelsea', price: world.round > 1 ? 3.5 : 4.2 }, { name: 'Draw', price: 3.7 }] }, { key: 'totals', outcomes: [{ name: 'Over', price: 1.95, point: 2.5 }, { name: 'Under', price: 1.95, point: 2.5 }] }, { key: 'spreads', outcomes: [{ name: 'Arsenal', price: 2.05, point: -0.5 }, { name: 'Chelsea', price: 1.85, point: 0.5 }] }] },
    { key: 'b2', title: 'Bet365', last_update: iso(0), markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: 1.85 }, { name: 'Chelsea', price: 4.0 }, { name: 'Draw', price: 3.6 }] }] },
  ] }]);
  if (u.includes('the-odds-api.com')) return json([]);
  return json({ error: 'unexpected ' + u }, 500);
}) as typeof fetch;

const ds = await buildLiveSnapshot({ footballData: 'x', apiFootball: 'y', apiFootballSeason: 2026, odds: 'z', oddsRegions: 'eu' }, { days: 7, force: new Set(['partidos', 'clasificaciones', 'lesiones', 'alineaciones', 'cuotas'] as const), competitions: ['PL', 'EL'], oddsRefresh: ['PL'] });
const an = analyze(ds);
const fx = ds.fixtures.find((f) => f.id === 'FD-900')!;
console.log({
  teams: Object.keys(ds.teams).length, fixtures: ds.fixtures.map((f) => `${f.id}:${f.status}`), recentArsenal: ds.teams['FD-T-1'].recent.length,
  rankArsenal: ds.teams['FD-T-1'].rank, objective: ds.teams['FD-T-1'].objective, rest: fx.restDaysHome, load: fx.matchesLast21Home,
  sources900: fx.sources.map((s) => `${s.name}:${s.verification}`), lineups: [fx.lineups?.home.status, fx.lineups?.away.status], updates: fx.updates,
  players: ds.players.map((p) => `${p.name}@${p.teamId}`), availability: ds.availability.map((a) => `${a.playerName}:${a.status}:${a.impactAttack.toFixed(3)}`),
  odds: ds.odds.map((o) => `${o.selectionId}=${o.price}(${o.bookmaker})`), coverage: ds.coverage,
  warnings: ds.warnings.map((w) => `${w.level}:${w.source}:${w.message.slice(0, 70)}`),
  models: Object.keys(an.models).length, value: an.selections.filter((s) => s.odds).map((s) => `${s.id} p=${s.prob.toFixed(3)} fair=${s.fair?.toFixed(3)} est=${s.estimated.toFixed(3)} ev=${s.ev?.toFixed(3)} ${s.confidence}`),
  adjustments: an.models['FD-900']?.adjustments.map((a) => a.reason),
});

// ---------- Dos actualizaciones consecutivas: cambios, registro y bitácora ----------
const { runRefresh, getRuns } = await import('./state');
const { loadHistory } = await import('./history');
const { CACHE_DIR } = await import('./util');
const K = { footballData: 'x', apiFootball: 'y', apiFootballSeason: 2026, odds: 'z', oddsRegions: 'eu' };
const all = ['partidos', 'clasificaciones', 'lesiones', 'alineaciones', 'cuotas'] as const;
world.round = 1;
for (const f of fs.readdirSync(CACHE_DIR)) fs.unlinkSync(path.join(CACHE_DIR, f));
const r1 = await runRefresh(K, 'manual', { force: [...all], oddsRefresh: 'todas' });
world.round = 2;
for (const f of fs.readdirSync(CACHE_DIR)) fs.unlinkSync(path.join(CACHE_DIR, f));
const r2 = await runRefresh(K, 'manual', { force: [...all], oddsRefresh: 'todas' });
const types = r2.refresh!.changes.map((c) => c.type);
console.log('2.ª actualización:', { version: r2.version, changes: r2.refresh!.changes.map((c) => `${c.type}: ${c.text.slice(0, 90)}`), requests: r2.refresh!.requests, recorded1: r1.refresh!.recorded, history: loadHistory().length, runs: getRuns().length });
const ok = r2.version === r1.version! + 1 && types.includes('cuota') && types.includes('lesion') && types.includes('alineacion') && getRuns().length === 2;
console.log(ok ? 'Prueba de actualización OK' : 'FALLO en la prueba de actualización');
if (!ok) process.exit(1);

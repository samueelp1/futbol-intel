// ⚠️ DATOS FICTICIOS DE DEMOSTRACIÓN ⚠️
// Equipos, jugadores, entrenadores, árbitros, lesiones y cuotas INVENTADOS para poder probar la interfaz
// y los modelos sin claves de API. No representan a ningún club ni persona real y NO sirven para apostar.
import {
  COMPETITIONS, type Availability, type CompetitionId, type Dataset, type Fixture, type HistoryEntry, type Lineup,
  type MatchRecord, type OddsQuote, type Player, type Position, type SourceRef, type TacticalProfile, type Team,
} from '../types';
import { analyze } from '../lib/evaluate';
import { clamp, hashString, mulberry32, samplePoisson, sampleGamma } from '../lib/stats';

const LEAGUE_TEAMS: Record<Exclude<CompetitionId, 'CL' | 'EL' | 'CDR' | 'NOR' | 'PPL' | 'DED' | 'TSL'>, string[]> = {
  PL: ['Ashford Rovers', 'Kingsmere United', 'Blackwater City', 'Harrowgate Athletic', 'Thornbury Town', 'Westvale FC'],
  PD: ['Real Montesierra', 'Atlético Riberal', 'CD Valdoria', 'UD Costaluz', 'Racing Peñalta', 'SD Altomar'],
  BL1: ['FC Halden', 'Grünwald 04', 'SV Eisenau', 'Borussia Lindtal', 'VfR Kaltenberg', 'Union Steinfeld'],
  SA: ['AC Valtorre', 'US Bellarno', 'Sporting Marveno', 'FC Castelrosso', 'Atletico Ombria', 'Virtus Lagomare'],
  FL1: ['Olympique Varenne', 'AS Montclair', 'FC Rivemont', 'Stade Belcourt', 'RC Lunel-Mer', 'AJ Corbières'],
};
const FIRST = ['Adrián', 'Bruno', 'Ciro', 'Dario', 'Elian', 'Fabio', 'Gael', 'Hugo', 'Iker', 'Jonas', 'Kai', 'Lior', 'Mateo', 'Nilo', 'Oriol', 'Pavel', 'Quim', 'Rafe', 'Silas', 'Teo', 'Ulises', 'Vito', 'Wim', 'Yago', 'Zeno', 'Alois', 'Benet', 'Cosme', 'Dorian', 'Emre'];
const LAST = ['Arvane', 'Belmonte', 'Corvel', 'Dastre', 'Elmquist', 'Ferrandi', 'Galvaro', 'Hollen', 'Isart', 'Jorvik', 'Kestrel', 'Lomart', 'Merano', 'Norvell', 'Ostrand', 'Pellucci', 'Quessant', 'Rambeau', 'Solvik', 'Tarrago', 'Ulmenau', 'Varesco', 'Wendling', 'Ximeno', 'Yardley', 'Zabaleta-Ruiz', 'Anselmi', 'Brodeur', 'Castellví', 'Dunmore'];
const FORMATIONS = ['4-3-3', '4-2-3-1', '3-4-2-1', '4-4-2', '3-5-2', '4-1-4-1'];
const STRENGTHS = ['presión tras pérdida muy coordinada', 'llegadas de segunda línea', 'centros desde banda derecha', 'transiciones rápidas tras robo', 'dominio del juego aéreo', 'circulación paciente en campo rival', 'extremos que atacan el uno contra uno', 'solidez en bloque medio'];
const VULNS = ['espacio a la espalda de los laterales', 'defensa de balón parado', 'transiciones defensivas lentas', 'sufre ante equipos que presionan alto', 'banda izquierda poco protegida', 'pérdidas en salida de balón', 'pocas ocasiones claras en ataque posicional', 'concede muchos centros por banda'];

export const DEMO_SOURCE = (now: string): SourceRef => ({ name: 'Generador DEMO (datos ficticios)', fetchedAt: now, verification: 'ficticio', note: 'Datos inventados para pruebas. No apostar con ellos.' });

interface Latent { att: number; def: number; style: number }

export function buildDemoDataset(today = new Date()): Dataset {
  const dayKey = today.toISOString().slice(0, 10);
  const rnd = mulberry32(hashString('demo-' + dayKey));
  const r = (a: number, b: number) => a + (b - a) * rnd();
  const ri = (a: number, b: number) => Math.floor(r(a, b + 1));
  const pickN = <T,>(arr: T[], n: number) => [...arr].sort(() => rnd() - 0.5).slice(0, n);
  const now = today.toISOString();
  const src = DEMO_SOURCE(now);
  const teams: Record<string, Team> = {};
  const latent: Record<string, Latent> = {};
  const players: Player[] = [];
  // Nombres ficticios únicos: (i mod 30, 7i + ⌊i/30⌋ mod 30) no se repite en 900 combinaciones
  let nameIdx = hashString(dayKey) % 30;
  const uniqueName = () => { const i = nameIdx++; return `${FIRST[i % 30]} ${LAST[(7 * i + Math.floor(i / 30)) % 30]}`; };

  // ---------- Equipos ----------
  for (const [lg, names] of Object.entries(LEAGUE_TEAMS) as [Exclude<CompetitionId, 'CL' | 'EL' | 'CDR'>, string[]][]) {
    const comp = COMPETITIONS[lg];
    const lat = names.map(() => ({ att: r(0.75, 1.35), def: r(0.72, 1.3), style: rnd() }));
    const order = lat.map((l, i) => ({ i, q: l.att / l.def })).sort((a, b) => b.q - a.q);
    const rankSlots = [ri(1, 3), ri(4, 6), ri(7, 9), ri(10, 13), ri(14, 16), ri(17, 20)];
    names.forEach((name, i) => {
      const id = `${lg}-${i}`;
      latent[id] = lat[i];
      const rank = rankSlots[order.findIndex((o) => o.i === i)];
      const played = 14;
      const objective = rank <= 4 ? 'Título / plazas de Champions' : rank <= 7 ? 'Plazas europeas' : rank >= 17 ? 'Permanencia' : 'Mitad de tabla';
      const coachChangeRecent = rnd() < 0.12;
      teams[id] = {
        id, name, short: name.split(' ').length > 2 ? name.split(' ').slice(-2).join(' ') : name, leagueId: lg, competitions: [lg],
        rank, leagueSize: 20, played, points: Math.round(clamp(40 - rank * 1.6 + r(-3, 3), 6, 38)), goalDiff: Math.round((lat[i].att - lat[i].def) * 14),
        objective, coach: `${FIRST[ri(0, 29)]} ${LAST[ri(0, 29)]}`, coachChangeRecent,
        context: [], recent: [], source: src,
      };
    });
    void comp;
  }
  const ids = Object.keys(teams);
  // Participantes europeos ficticios
  const byLeague = (lg: string) => ids.filter((id) => id.startsWith(lg + '-')).sort((a, b) => (teams[a].rank ?? 20) - (teams[b].rank ?? 20));
  const clTeams: string[] = [];
  const elTeams: string[] = [];
  for (const lg of Object.keys(LEAGUE_TEAMS)) {
    const s = byLeague(lg);
    clTeams.push(s[0], s[1]);
    elTeams.push(s[2]);
  }
  clTeams.forEach((id) => teams[id].competitions.push('CL'));
  elTeams.forEach((id) => teams[id].competitions.push('EL'));

  // ---------- Historial reciente (10 partidos) ----------
  for (const id of ids) {
    const t = teams[id];
    const L = latent[id];
    const comp = COMPETITIONS[t.leagueId];
    const recs: MatchRecord[] = [];
    for (let k = 0; k < 10; k++) {
      const home = k % 2 === (hashString(id) % 2);
      const euro = t.competitions.length > 1 && k % 3 === 1;
      const oppPool = ids.filter((o) => o !== id && (euro ? !o.startsWith(t.leagueId) : o.startsWith(t.leagueId + '-')));
      const oppId = oppPool.length && rnd() < 0.6 ? oppPool[ri(0, oppPool.length - 1)] : `F-${t.leagueId}-${ri(1, 14)}`;
      const oppL = latent[oppId] ?? { att: r(0.8, 1.15), def: r(0.85, 1.2), style: rnd() };
      const oppRank = teams[oppId]?.rank ?? ri(5, 20);
      const avg = comp.avgGoals / 2;
      const xg = clamp(sampleGamma(9, (avg * L.att * oppL.def * (home ? comp.homeFactor : 2 - comp.homeFactor)) / 9, rnd), 0.1, 4.5);
      const xga = clamp(sampleGamma(9, (avg * oppL.att * L.def * (home ? 2 - comp.homeFactor : comp.homeFactor)) / 9, rnd), 0.1, 4.5);
      const gf = samplePoisson(xg, rnd);
      const ga = samplePoisson(xga, rnd);
      const shots = Math.round(xg / 0.105 + r(-2, 2));
      const shotsAgainst = Math.round(xga / 0.105 + r(-2, 2));
      const poss = Math.round(clamp(50 + (L.att - oppL.att) * 18 + (L.style - 0.5) * 16 + r(-5, 5), 28, 74));
      recs.push({
        date: new Date(today.getTime() - (k * 3.6 + 3 + r(0, 1)) * 86400e3).toISOString().slice(0, 10),
        competition: euro ? (t.competitions.includes('CL') ? 'CL' : 'EL') : t.leagueId,
        opponentId: oppId, opponentName: teams[oppId]?.name ?? `Club ficticio ${oppId.split('-').pop()}`, opponentRank: oppRank, home,
        gf, ga, htGf: Math.min(gf, samplePoisson(gf * 0.44, rnd)), htGa: Math.min(ga, samplePoisson(ga * 0.44, rnd)),
        xg: +xg.toFixed(2), xga: +xga.toFixed(2), shots: Math.max(2, shots), shotsAgainst: Math.max(2, shotsAgainst),
        sot: Math.max(0, Math.round(shots * r(0.28, 0.42))), sotAgainst: Math.max(0, Math.round(shotsAgainst * r(0.28, 0.42))),
        bigChances: Math.max(0, Math.round(xg * 1.5 + r(-0.6, 0.6))), possession: poss,
        corners: Math.max(0, Math.round(2.2 + shots * 0.2 + (poss - 50) * 0.05 + r(-1.5, 1.5))),
        cornersAgainst: Math.max(0, Math.round(2.2 + shotsAgainst * 0.2 - (poss - 50) * 0.05 + r(-1.5, 1.5))),
        fouls: Math.round(r(8, 15) + (50 - poss) * 0.06), yellow: samplePoisson(comp.avgYellow / 2 * r(0.7, 1.3), rnd), red: rnd() < 0.04 ? 1 : 0,
      });
    }
    t.recent = recs;
    const f5 = recs.slice(0, 5).reduce((p, x) => p + (x.gf > x.ga ? 3 : x.gf === x.ga ? 1 : 0), 0);
    if (f5 >= 12) t.context.push('Racha muy positiva en las últimas cinco jornadas.');
    if (f5 <= 3) t.context.push('Crisis de resultados: presión sobre el cuerpo técnico.');
    if (t.coachChangeRecent) t.context.push(`Nuevo entrenador desde hace ${ri(1, 3)} partidos: muestra táctica reducida.`);
    if (t.competitions.length > 1) t.context.push(`Compite en ${t.competitions.includes('CL') ? 'Champions' : 'Europa League'}: posible rotación en liga.`);
    // Perfil táctico
    const L2 = latent[id];
    const tac: TacticalProfile = {
      coach: t.coach as string, formation: FORMATIONS[ri(0, FORMATIONS.length - 1)],
      pressing: Math.round(clamp(45 + (L2.style - 0.5) * 50 + (L2.att - 1) * 30 + r(-8, 8), 20, 92)),
      blockHeight: L2.style > 0.62 ? 'alto' : L2.style < 0.3 ? 'bajo' : 'medio',
      transitions: ri(35, 85), widePlay: ri(35, 85), setPieceThreat: ri(35, 85), setPieceVulnerability: ri(25, 80),
      possession: Math.round(recs.reduce((s, x) => s + (x.possession ?? 50), 0) / recs.length),
      buildUp: L2.style > 0.55 ? 'corto' : L2.style < 0.3 ? 'directo' : 'mixto',
      strengths: pickN(STRENGTHS, 3), vulnerabilities: pickN(VULNS, 2), source: src,
    };
    t.tactics = tac;
    // ---------- Jugadores ----------
    const minsBase = 14 * 90;
    const roster: { pos: Position; role: string; share: number }[] = [
      { pos: 'FW', role: 'Delantero centro', share: 0.36 }, { pos: 'FW', role: 'Extremo', share: 0.18 },
      { pos: 'MF', role: 'Mediapunta', share: 0.12 }, { pos: 'MF', role: 'Pivote', share: 0.04 },
      { pos: 'DF', role: 'Central', share: 0.05 }, { pos: 'GK', role: 'Portero', share: 0 },
    ];
    const teamXg = recs.reduce((s, x) => s + (x.xg ?? 0), 0) * 1.4; // ≈14 partidos
    roster.forEach((ro, j) => {
      const minutes = Math.round(minsBase * r(ro.pos === 'GK' ? 0.9 : 0.55, 0.97));
      const xgp = +(teamXg * ro.share * (minutes / minsBase) * r(0.8, 1.2)).toFixed(1);
      const shots = Math.round(xgp / (ro.pos === 'FW' ? 0.14 : 0.08) + r(0, 4));
      const start = ro.pos === 'GK' ? 0.97 : j === 1 || j === 3 ? r(0.55, 0.9) : r(0.82, 0.98);
      players.push({
        id: `${id}-p${j}`, name: uniqueName(), teamId: id,
        position: ro.pos, role: ro.role, apps: 14, starts: Math.round(14 * clamp(minutes / minsBase + 0.05, 0, 1)), minutes,
        goals: ro.pos === 'GK' ? 0 : samplePoisson(xgp, rnd), xg: ro.pos === 'GK' ? 0 : xgp, shots: ro.pos === 'GK' ? 0 : shots,
        sot: ro.pos === 'GK' ? 0 : Math.round(shots * r(0.3, 0.45)), assists: samplePoisson(teamXg * (ro.pos === 'MF' && j === 2 ? 0.14 : 0.05) * 0.85, rnd),
        xa: +(teamXg * (ro.pos === 'MF' && j === 2 ? 0.14 : ro.pos === 'GK' ? 0.003 : 0.05) * r(0.8, 1.2)).toFixed(1),
        keyPasses: Math.round((minutes / 90) * (j === 2 ? 2.2 : ro.pos === 'FW' ? 1.1 : 0.6) * r(0.8, 1.2)),
        chancesCreated: Math.round((minutes / 90) * (j === 2 ? 2.6 : 1.0) * r(0.8, 1.2)),
        bigChances: ro.pos === 'FW' ? Math.round(xgp * 1.3) : Math.round(xgp),
        tackles: Math.round((minutes / 90) * (ro.pos === 'DF' ? 2.1 : ro.pos === 'MF' ? (j === 3 ? 2.8 : 1.4) : 0.6) * r(0.8, 1.2)),
        interceptions: Math.round((minutes / 90) * (ro.pos === 'DF' ? 1.6 : ro.pos === 'MF' ? 1.2 : 0.3) * r(0.8, 1.2)),
        clearances: Math.round((minutes / 90) * (ro.pos === 'DF' ? 4.2 : ro.pos === 'MF' ? 1.0 : 0.3) * r(0.8, 1.2)),
        duelsWonPct: Math.round(r(42, 64)), fouls: Math.round((minutes / 90) * r(0.6, 1.8)),
        errors: ro.pos === 'DF' || ro.pos === 'GK' ? ri(0, 3) : 0, yellow: ri(0, ro.pos === 'GK' ? 1 : 5), red: rnd() < 0.05 ? 1 : 0,
        ...(ro.pos === 'GK' ? { saves: Math.round(recs.reduce((s, x) => s + (x.sotAgainst ?? 4) - x.ga, 0) * 1.4), savePct: +r(0.62, 0.78).toFixed(2), goalsPrevented: +r(-3, 4).toFixed(1), cleanSheets: ri(1, 6) } : {}),
        penaltyTaker: j === 0, last5Minutes: Array.from({ length: 5 }, () => (rnd() < start ? ri(60, 90) : ri(0, 25))),
        startProb: j === 1 && rnd() < 0.3 ? undefined : +start.toFixed(2), minutesIfStart: ro.pos === 'GK' || ro.pos === 'DF' ? 90 : ri(70, 85),
        source: src,
      });
    });
  }

  // ---------- Calendario ----------
  const fixtures: Fixture[] = [];
  const at = (dayOffset: number, h: number, m: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const plan: { comp: CompetitionId; day: number; h: number; m: number }[] = [
    { comp: 'CL', day: 0, h: 18, m: 45 }, { comp: 'CL', day: 0, h: 21, m: 0 }, { comp: 'CL', day: 0, h: 21, m: 0 },
    { comp: 'EL', day: 1, h: 18, m: 45 }, { comp: 'EL', day: 1, h: 21, m: 0 },
    { comp: 'PL', day: 3, h: 16, m: 0 }, { comp: 'PD', day: 3, h: 18, m: 30 }, { comp: 'SA', day: 3, h: 20, m: 45 }, { comp: 'BL1', day: 3, h: 15, m: 30 },
    { comp: 'FL1', day: 4, h: 17, m: 0 }, { comp: 'PL', day: 4, h: 17, m: 30 }, { comp: 'PD', day: 4, h: 21, m: 0 }, { comp: 'BL1', day: 4, h: 18, m: 30 },
    { comp: 'SA', day: 5, h: 18, m: 0 }, { comp: 'FL1', day: 5, h: 20, m: 45 },
  ];
  const usedByDay = new Map<number, Set<string>>();
  plan.forEach((p, i) => {
    const used = usedByDay.get(p.day) ?? new Set<string>();
    usedByDay.set(p.day, used);
    const pool = (p.comp === 'CL' ? clTeams : p.comp === 'EL' ? elTeams : ids.filter((x) => x.startsWith(p.comp + '-'))).filter((x) => !used.has(x));
    const sh = [...pool].sort(() => rnd() - 0.5);
    let homeId = sh[0];
    let awayId = sh.find((x) => x !== homeId && (p.comp === 'CL' || p.comp === 'EL' ? x.split('-')[0] !== homeId.split('-')[0] : true)) ?? sh[1];
    if (!homeId || !awayId) return;
    used.add(homeId); used.add(awayId);
    const kickoff = at(p.day, p.h, p.m);
    const hoursTo = (new Date(kickoff).getTime() - today.getTime()) / 3.6e6;
    const lineupFor = (tid: string): Lineup => {
      const sq = players.filter((x) => x.teamId === tid);
      if (hoursTo <= 1.2 && hoursTo > -2) return { teamId: tid, status: 'confirmada', formation: teams[tid].tactics?.formation, starters: sq.filter(() => rnd() < 0.85).map((x) => x.id), source: src };
      if (hoursTo <= 30) return { teamId: tid, status: 'probable', formation: teams[tid].tactics?.formation, starters: sq.filter((x) => (x.startProb ?? 0.6) > 0.7).map((x) => x.id), source: src };
      return { teamId: tid, status: 'sin_datos', starters: [] };
    };
    const hasRef = rnd() < 0.7;
    fixtures.push({
      id: `DEMO-${dayKey}-${i}`, competition: p.comp, kickoff, homeId, awayId, venue: `Estadio ficticio de ${teams[homeId].name}`,
      stage: p.comp === 'CL' || p.comp === 'EL' ? 'Fase liga — jornada 6 (ficticia)' : `Jornada ${15 + (p.day > 3 ? 1 : 0)} (ficticia)`,
      status: 'programado', restDaysHome: ri(2, 7), restDaysAway: ri(2, 7), matchesLast21Home: ri(4, 7), matchesLast21Away: ri(4, 7),
      referee: hasRef ? { name: `${FIRST[ri(0, 29)]} ${LAST[ri(0, 29)]} (ficticio)`, yellowPerGame: +r(3.2, 5.6).toFixed(1), source: src } : undefined,
      updates: { inicial: new Date(today.getTime() - 3 * 86400e3).toISOString(), previa: hoursTo < 30 ? new Date(today.getTime() - 2 * 3600e3).toISOString() : undefined, alineaciones: hoursTo <= 1.2 ? now : undefined },
      lineups: { home: lineupFor(homeId), away: lineupFor(awayId) },
      sources: [src],
    });
  });

  // ---------- Disponibilidad (lesiones, sanciones, dudas...) ----------
  const availability: Availability[] = [];
  const STATUSES: Availability['status'][] = ['confirmado', 'muy_probable', 'duda', 'no_disponible', 'no_verificado'];
  for (const fx of fixtures) {
    for (const tid of [fx.homeId, fx.awayId]) {
      if (availability.some((a) => a.teamId === tid)) continue;
      const sq = players.filter((x) => x.teamId === tid);
      const n = ri(0, 2);
      for (const pl of pickN(sq.filter((x) => x.position !== 'GK'), n)) {
        const type = (['lesion', 'lesion', 'sancion', 'duda', 'recuperado', 'rotacion'] as Availability['type'][])[ri(0, 5)];
        const status = type === 'sancion' ? 'confirmado' : type === 'duda' ? 'duda' : type === 'recuperado' ? 'muy_probable' : STATUSES[ri(0, 4)];
        const atkImpact = pl.position === 'FW' ? (pl.role === 'Delantero centro' ? 0.12 : 0.06) : pl.position === 'MF' ? 0.05 : 0.01;
        const defImpact = pl.position === 'DF' ? 0.08 : pl.role === 'Pivote' ? 0.05 : 0.01;
        const alt = sq.find((x) => x.position === pl.position && x.id !== pl.id);
        availability.push({
          id: `${fx.id}-${pl.id}`, playerId: pl.id, playerName: pl.name, teamId: tid, type, status,
          detail: { lesion: 'Molestias musculares (ficticio)', sancion: 'Acumulación de amarillas (ficticio)', duda: 'Golpe en el último entrenamiento (ficticio)', recuperado: 'Recibe el alta médica (ficticio)', rotacion: 'Candidato a descanso por carga (ficticio)' }[type],
          expectedReturn: type === 'lesion' ? `${ri(1, 4)} semanas (estimación ficticia)` : undefined,
          impactAttack: type === 'recuperado' ? 0 : atkImpact, impactDefence: type === 'recuperado' ? 0 : defImpact,
          impactText: type === 'recuperado'
            ? `Su vuelta recupera ${pl.role?.toLowerCase()} titular; no se aplica penalización.`
            : pl.position === 'FW'
              ? `Pierde ${Math.round(atkImpact * 100)} % de producción ofensiva estimada. ${alt ? `${alt.name} gana protagonismo (más tiros y minutos).` : ''}`
              : pl.position === 'DF'
                ? `Defensa menos fiable: +${Math.round(defImpact * 100)} % de goles concedidos estimados y más balón parado en contra.`
                : `Menor control del centro del campo: −${Math.round(atkImpact * 100)} % ataque, +${Math.round(defImpact * 100)} % goles en contra.`,
          marketsAffected: pl.position === 'FW' ? ['Goles del equipo', 'Goleador', 'Tiros del sustituto'] : pl.position === 'DF' ? ['Goles en contra', 'Ambos marcan', 'Córneres en contra'] : ['1X2', 'Goles', 'Tarjetas'],
          source: { ...src, publishedAt: new Date(today.getTime() - ri(2, 40) * 3600e3).toISOString() },
        });
      }
    }
  }

  const base: Dataset = {
    mode: 'demo', generatedAt: now, teams, fixtures, players, availability, odds: [], sources: [src],
    warnings: [{ level: 'warn', source: 'DEMO', message: 'Modo demostración: todos los equipos, jugadores, lesiones y cuotas son FICTICIOS. Configura las claves de API en el servidor para usar datos reales.' }],
    coverage: { fixtures: true, standings: true, results: true, xg: true, advancedStats: true, injuries: true, lineups: true, playerStats: true, tactics: true, odds: true, referees: true },
  };
  // ---------- Cuotas ficticias: visión de "mercado" = modelo con ruido + margen ----------
  const an = analyze(base);
  const odds: OddsQuote[] = [];
  const fam = new Map<string, typeof an.selections>();
  for (const s of an.selections) fam.set(s.fixtureId + '|' + s.family, [...(fam.get(s.fixtureId + '|' + s.family) ?? []), s]);
  for (const [, list] of fam) {
    const s0 = list[0];
    if (s0.family === 'DC') continue;
    if (s0.group === 'jugadores' && rnd() < 0.35) continue; // no todas las casas ofrecen todos los props
    const noisy = list.map((s) => clamp(s.prob * Math.exp((rnd() - 0.5) * 0.3), 0.02, 0.97));
    const tot = noisy.reduce((a, b) => a + b, 0);
    const fairP = s0.exhaustive ? noisy.map((x) => x / tot) : noisy;
    const margin = s0.exhaustive ? (s0.group === 'resultado' || s0.family.startsWith('OU') ? r(0.04, 0.06) : r(0.06, 0.09)) : r(0.08, 0.14);
    list.forEach((s, i) => {
      const price = +clamp(1 / (fairP[i] * (1 + margin)), 1.02, 51).toFixed(2);
      if (price < 1.03) return;
      odds.push({
        fixtureId: s.fixtureId, selectionId: s.id, price, bookmaker: 'Casa ficticia DEMO', fetchedAt: now,
        openingPrice: +clamp(price * Math.exp((rnd() - 0.5) * 0.12), 1.01, 60).toFixed(2), openingAt: new Date(today.getTime() - 2 * 86400e3).toISOString(), verification: 'ficticio',
      });
    });
  }
  // DC a partir del 1X2 ficticio
  for (const fx of fixtures) {
    const q = (k: string) => odds.find((o) => o.fixtureId === fx.id && o.selectionId === `1X2:${k}`)?.price;
    const [h, d, a] = [q('H'), q('D'), q('A')];
    if (!h || !d || !a) continue;
    for (const [id, x, y] of [['DC:1X', h, d], ['DC:12', h, a], ['DC:X2', d, a]] as const)
      odds.push({ fixtureId: fx.id, selectionId: id, price: +(1 / (1 / x + 1 / y) * 0.98).toFixed(2), bookmaker: 'Casa ficticia DEMO', fetchedAt: now, verification: 'ficticio' });
  }
  return { ...base, odds };
}

/** Historial FICTICIO para probar la pestaña de seguimiento. */
export function buildDemoHistory(today = new Date()): HistoryEntry[] {
  const rnd = mulberry32(hashString('hist-' + today.toISOString().slice(0, 10)));
  const comps = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'EL'] as CompetitionId[];
  const markets = [
    { id: '1X2:H', group: 'resultado', m: '1X2', l: 'Gana local' }, { id: 'OU:2.5:O', group: 'goles', m: 'Goles totales 2.5', l: 'Más de 2.5' },
    { id: 'BTTS:Y', group: 'goles', m: 'Ambos marcan', l: 'Sí' }, { id: 'CRN:9.5:O', group: 'corneres', m: 'Córneres 9.5', l: 'Más de 9.5' },
    { id: 'CRD:4.5:U', group: 'tarjetas', m: 'Tarjetas 4.5', l: 'Menos de 4.5' }, { id: 'PG:x', group: 'jugadores', m: 'Goleador', l: 'Delantero ficticio marca' },
    { id: 'DNB:A', group: 'resultado', m: 'Draw No Bet', l: 'Visitante' },
  ];
  const out: HistoryEntry[] = [];
  for (let i = 0; i < 140; i++) {
    const daysAgo = 2 + Math.floor(rnd() * 70);
    const created = new Date(today.getTime() - daysAgo * 86400e3);
    const comp = comps[Math.floor(rnd() * comps.length)];
    const mk = markets[Math.floor(rnd() * markets.length)];
    const est = 0.3 + rnd() * 0.45;
    const odds = +(1 / (est * (0.92 + rnd() * 0.12))).toFixed(2);
    // Calibración imperfecta a propósito: el "modelo" ficticio sobreestima un poco las probabilidades altas
    const truth = est - (est > 0.55 ? 0.05 : 0) + (rnd() - 0.5) * 0.04;
    const status = rnd() < 0.8 ? 'recomendada' : 'descartada';
    const res = rnd() < 0.04 ? 'nula' : rnd() < truth ? 'ganada' : 'perdida';
    const closing = +(odds * (0.93 + rnd() * 0.12)).toFixed(2);
    const fxLabel = `Equipo ficticio ${Math.floor(rnd() * 90)} vs Equipo ficticio ${Math.floor(rnd() * 90)}`;
    const leg = { fixtureId: `DEMO-H-${i}`, fixtureLabel: fxLabel, kickoff: created.toISOString(), competition: comp, selectionId: mk.id, group: mk.group, marketLabel: mk.m, selectionLabel: mk.l, odds, estimatedProb: est, modelProb: est + (rnd() - 0.5) * 0.04, ev: est * odds - 1, confidence: rnd() < 0.4 ? 'Alta' : 'Media', result: res as HistoryEntry['result'], closingOdds: closing };
    out.push({
      id: `demo-h-${i}`, key: `demo-h-${i}`, createdAt: created.toISOString(), phase: (['inicial', 'previa', 'alineaciones'] as const)[i % 3],
      kind: 'simple', status, discardReason: status === 'descartada' ? 'Confianza baja (ficticio)' : undefined,
      legs: [leg], totalOdds: odds, jointProb: est, stake: 1, demo: true, result: res as HistoryEntry['result'], closingOdds: closing,
      settledAt: new Date(created.getTime() + 86400e3).toISOString(), settledBy: 'auto',
    });
  }
  // Combinadas ficticias
  const types = [['Conservadora', 2], ['Equilibrada', 5], ['Intermedia', 10], ['Arriesgada', 20], ['Muy arriesgada', 40]] as const;
  for (let i = 0; i < 40; i++) {
    const [label, target] = types[i % 5];
    const odds = +(target * (0.85 + rnd() * 0.35)).toFixed(2);
    const p = (1 / odds) * (0.9 + rnd() * 0.25);
    const created = new Date(today.getTime() - (2 + Math.floor(rnd() * 60)) * 86400e3);
    out.push({
      id: `demo-c-${i}`, key: `demo-c-${i}`, createdAt: created.toISOString(), phase: 'previa', kind: 'combinada', status: 'recomendada',
      comboType: label, comboMode: rnd() < 0.5 ? 'probabilidad' : 'valor', legs: [], totalOdds: odds, jointProb: Math.min(0.9, p), stake: 1, demo: true,
      result: rnd() < p ? 'ganada' : 'perdida', settledAt: new Date(created.getTime() + 2 * 86400e3).toISOString(), settledBy: 'manual',
    });
  }
  return out;
}

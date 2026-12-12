// Comprobaciones numéricas básicas de los modelos (npm test). Usa solo datos FICTICIOS.
import { expectedScore, eloLambdas, fitGoalsPerElo, marginMult, runElo } from './elo';
import { buildDemoDataset, buildDemoHistory } from '../data/demo';
import { analyze, bookFor, BOOK_REFERENCE, PLAY_BOOK } from './evaluate';
import { buildCombo, COMBO_DEFS, sensibleForCombos, maxLegsFor } from './combos';
import { expectedValue, fairPower, fairProportional, impliedProb, overround } from './odds';
import { poissonCdf, negBinCdf } from './stats';
import { minutesIfPlays, settleSelection } from './model';
import { calibration, perf } from './tracking';
import { autoResult, payoutOdds } from './historyUtil';
import { dailyPicks, DAILY_STAKE_COMBO, DAILY_STAKE_SIMPLE, FORCED_SLOTS, pickSingle, SIMPLE_ODDS, withEstimatedOdds, COUNTED_SLOTS, inTracking } from './daily';
import { profitOf } from './tracking';
import type { HistoryEntry } from '../types';
import { evaluateNbaProps, fitProps, pOver, projectGame } from './nbaProps';
import type { NbaDataset, NbaLog, NbaPlayer } from '../types';

let fails = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { fails++; console.error('✗', msg); } else console.log('✓', msg); };
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

ok(near(impliedProb(2), 0.5), 'probabilidad implícita 1/2.00 = 50 %');
ok(near(expectedValue(0.55, 2), 0.1), 'EV = 0.55 × 2.00 − 1 = +10 %');
const o = [2.1, 3.4, 3.6];
ok(near(fairProportional(o).reduce((a, b) => a + b), 1), 'proporcional suma 1');
ok(near(fairPower(o).reduce((a, b) => a + b), 1, 1e-6), 'potencia suma 1');
ok(overround(o) > 0, `margen 1X2 ejemplo = ${(overround(o) * 100).toFixed(2)} %`);
ok(near(poissonCdf(30, 2.5), 1, 1e-9), 'CDF Poisson converge a 1');
ok(near(negBinCdf(80, 10, 20), 1, 1e-6), 'CDF binomial negativa converge a 1');
ok(settleSelection('OU:2.5:O', 2, 1) === 'ganada' && settleSelection('DNB:H', 1, 1) === 'nula' && settleSelection('AH:-1.5:H', 2, 1) === 'perdida', 'liquidación automática de mercados');
{
  // Elo propio: partido igualado = 50 %; el que gana sube lo mismo que baja el otro; 3 goles de diferencia cuentan más
  const r = runElo([{ date: '2026-09-01', home: 'a', away: 'b', hg: 2, ag: 0 }, { date: '2026-09-08', home: 'b', away: 'c', hg: 1, ag: 1 }], () => 'E0');
  const sum = [...r.teams.values()].reduce((x, t) => x + t.elo, 0);
  ok(Math.abs(expectedScore(0) - 0.5) < 1e-9 && marginMult(3) === 1.75 && r.teams.get('a')!.elo > 1780 && r.teams.get('b')!.elo < 1780 && Math.abs(sum - 3 * 1780) < 1e-6,
    'Elo: 50 % a igualdad, sube el que gana y suma constante');
  const e0 = eloLambdas(0, 2.6), e1 = eloLambdas(170, 2.6);
  ok(Math.abs(e0.h - 1.3) < 1e-9 && e1.h > e1.a && Math.abs(e1.h + e1.a - 2.6) < 1e-9 && fitGoalsPerElo([{ dr: 100, gd: 1 }]) === undefined,
    `Elo → goles: igualados 1,3/1,3; con 170 puntos de ventaja ${e1.h.toFixed(2)}/${e1.a.toFixed(2)}`);
}
ok(settleSelection('CRN:9.5:O', 1, 0, { home: 6, away: 5 }) === 'ganada' && settleSelection('CRN:9.5:U', 1, 0, { home: 6, away: 5 }) === 'perdida' && settleSelection('CRN:9.5:O', 1, 0) === undefined,
  'córneres: se liquidan con los córneres del partido y quedan pendientes mientras no llegan');

const ds = buildDemoDataset(new Date('2026-12-02T10:00:00Z'));
const an = analyze(ds);

// Cuotas de Winamax: el valor se calcula con su precio y la probabilidad justa sigue saliendo de la referencia (FICTICIO)
{
  const q0 = ds.odds.find((q) => q.selectionId === '1X2:H' && q.reference !== false)!;
  const wq = { ...q0, bookmaker: PLAY_BOOK, price: +(q0.price * 1.08).toFixed(2), reference: false };
  const dsW = { ...ds, odds: [...ds.odds, wq] };
  ok(bookFor(ds) === BOOK_REFERENCE && bookFor(dsW) === PLAY_BOOK, 'casa: Winamax si hay cuotas suyas; referencia en el modo demo');
  const aW = analyze(dsW, bookFor(dsW));
  const sW = aW.selections.find((s) => s.fixtureId === q0.fixtureId && s.id === '1X2:H');
  const sR = an.selections.find((s) => s.fixtureId === q0.fixtureId && s.id === '1X2:H');
  ok(sW?.odds === wq.price && sW?.bookmaker === PLAY_BOOK && sR?.fair !== undefined && near(sW?.fair ?? 0, sR.fair ?? -1), 'valor con la cuota de Winamax y probabilidad justa de la casa de referencia');
  ok(aW.selections.filter((s) => s.odds).every((s) => s.bookmaker === PLAY_BOOK), 'sin cuota de Winamax no se usa la de otra casa');
}
const models = Object.values(an.models);
ok(models.length === ds.fixtures.length, `modelos generados: ${models.length}`);
for (const m of models.slice(0, 3)) {
  const s = m.probs.H + m.probs.D + m.probs.A;
  ok(near(s, 1, 1e-6), `1X2 suma 1 (${m.fixture.id}) λ=${m.lambdaH.toFixed(2)}-${m.lambdaA.toFixed(2)} H/D/A=${[m.probs.H, m.probs.D, m.probs.A].map((x) => x.toFixed(3)).join('/')}`);
  ok(Math.abs(m.probs.H - m.mc.pH) < 0.06, `Monte Carlo coherente con Poisson (H ${m.probs.H.toFixed(3)} vs ${m.mc.pH.toFixed(3)})`);
}
const values = an.selections.filter((s) => s.isValue);
console.log(`selecciones: ${an.selections.length}, con valor: ${values.length}, recomendadas: ${an.selections.filter((s) => s.recommended).length}`);
console.log('confianza:', ['Alta', 'Media', 'Baja', 'Sin recomendación'].map((c) => `${c}=${an.selections.filter((s) => s.confidence === c).length}`).join(' '));
console.log(`regresión goles~xG: goles = ${an.regression.intercept.toFixed(3)} + ${an.regression.slope.toFixed(3)}·xG (R²=${an.regression.r2.toFixed(2)}, n=${an.regression.n})`);
for (const mode of ['probabilidad', 'valor'] as const)
  for (const d of COMBO_DEFS) {
    const t0 = Date.now();
    const c = buildCombo(an.selections, d, mode, 0, new Date('2026-12-02T10:00:00Z').getTime());
    console.log(`${mode.padEnd(12)} ${d.label.padEnd(15)} ${c.noProposalReason ? 'SIN PROPUESTA: ' + c.noProposalReason.slice(0, 60) : `${c.legs.length} patas cuota ${c.totalOdds.toFixed(2)} p=${(c.jointProb * 100).toFixed(1)}% EV=${(c.ev * 100).toFixed(1)}% conf=${c.confidence} alt=${c.alternatives}`} (${Date.now() - t0} ms)`);
    if (!c.noProposalReason) ok(c.totalOdds >= d.target * 0.8 && c.totalOdds <= d.target * 1.3 && new Set(c.legs.map((l) => l.fixtureId)).size === c.legs.length, `combinada ${d.label} dentro de tolerancia y sin repetir partido`);
  }
import('./combos').then(() => undefined);
{
  const { comboDays, localDay } = await import('./combos');
  const days = comboDays(an.selections, new Date('2026-12-02T10:00:00Z').getTime());
  let sameDayOk = true, built = 0;
  for (const day of days) for (const d of COMBO_DEFS) {
    const c = buildCombo(an.selections, d, 'valor', 0, new Date('2026-12-02T10:00:00Z').getTime(), day);
    if (c.noProposalReason) continue;
    built++;
    if (!c.legs.every((l) => localDay(l.kickoff) === day)) sameDayOk = false;
  }
  // Alternativas por pata: mismas reglas y cuota total dentro de ±margen del objetivo
  const { legAlternatives, finalizeCombo } = await import('./combos');
  let altCount = 0, altOk = true;
  for (const day of days) for (const d of COMBO_DEFS) {
    const c = buildCombo(an.selections, d, 'probabilidad', 0, new Date('2026-12-02T10:00:00Z').getTime(), day);
    if (c.noProposalReason) continue;
    c.legs.forEach((_, i) => {
      for (const alt of legAlternatives(c, i, an.selections, 2, new Date('2026-12-02T10:00:00Z').getTime())) {
        altCount++;
        const legs = c.legs.map((l, j) => (j === i ? alt : l));
        const nc = finalizeCombo(c, legs);
        const fx = new Set(legs.map((l) => l.fixtureId));
        if (fx.size !== legs.length || !legs.every((l) => localDay(l.kickoff) === day) || nc.totalOdds < d.target * 0.8 || nc.totalOdds > d.target * 1.3) altOk = false;
      }
    });
  }
  ok(altOk && altCount > 0, `alternativas por pata: ${altCount} propuestas, todas válidas (mismo día, sin repetir partido, cuota en objetivo)`);
  ok(sameDayOk, `combinadas del mismo día: ${built} construidas en ${days.length} días, todas con patas del mismo día`);
}

// ---------- NBA: mercados de jugador con datos FICTICIOS ----------
{
  ok(pOver(19.5, 22, 7) > pOver(24.5, 22, 7) && pOver(24.5, 22, 7) > pOver(29.5, 22, 7), 'P(más) baja al subir la línea');
  ok(near(pOver(0.5, 1e-9, 7), 0, 1e-6), 'P(más de 0.5) ≈ 0 con media 0');
  const teams = { '1': { id: '1', name: 'Ficticios Uno', city: 'A', abbr: 'FUN', conference: 'East', division: 'X' }, '2': { id: '2', name: 'Ficticios Dos', city: 'B', abbr: 'FDO', conference: 'West', division: 'Y' } };
  const players: Record<string, NbaPlayer> = {};
  for (let i = 0; i < 16; i++) {
    const team = i < 8 ? '1' : '2', opp = team === '1' ? '2' : '1';
    const logs: NbaLog[] = [];
    for (let d = 0; d < 20; d++) {
      if (i === 7 && d === 19) continue; // el jugador 7 no juega el último partido de su equipo
      const day = `2026-11-${String(d + 1).padStart(2, '0')}`;
      logs.push([day, opp, d % 2, 30, 20 + ((d * 7 + i) % 9) - 4, 6 + ((d + i) % 5) - 2, 4 + ((d * 3 + i) % 5) - 2, 2 + ((d + 2 * i) % 3) - 1]);
    }
    players[`P${i}`] = { id: `P${i}`, name: `Jugador Ficticio ${i}`, teamId: team, logs };
  }
  const g = { id: 'NBA-X', date: '2026-12-02', datetime: '2026-12-03T00:30:00Z', status: 'programado' as const, homeId: '1', awayId: '2', postseason: false };
  const q = (pid: string, side: string, price: number) => ({ fixtureId: 'NBA-X', selectionId: `P:PTS:19.5:${side}:${pid}`, price, bookmaker: 'Ficticia', fetchedAt: '2026-12-02T10:00:00Z', verification: 'ficticio' as const });
  const nds: NbaDataset = { generatedAt: '2026-12-02T10:00:00Z', season: 2026, teams, games: [g], odds: [], sources: [], warnings: [], players, props: [q('P0', 'O', 1.9), q('P0', 'U', 1.9), q('P7', 'O', 1.9), q('P7', 'U', 1.9)] };
  const pf = fitProps(nds)!;
  const proj = projectGame(nds, pf, g);
  const p0 = proj.find((p) => p.player.id === 'P0')!;
  ok(proj.length === 16 && Math.abs(p0.mu.PTS - 20) < 1.5, `proyección de puntos coherente con la media (${p0.mu.PTS.toFixed(1)} vs ~20)`);
  ok(!proj.find((p) => p.player.id === 'P7')!.active && p0.active, 'jugador que no jugó el último partido de su equipo marcado como posible baja');
  const ps = evaluateNbaProps(nds, pf, new Date('2026-12-02T10:00:00Z').getTime());
  const o0 = ps.find((s) => s.id === 'P:PTS:19.5:O:P0')!, u0 = ps.find((s) => s.id === 'P:PTS:19.5:U:P0')!;
  ok(ps.length === 4 && near(o0.fair! + u0.fair!, 1, 1e-6) && near(o0.prob + u0.prob, 1, 1e-6), 'cuotas de jugador: pareja más/menos sin margen suma 1');
  ok(ps.filter((s) => s.playerId === 'P7').every((s) => s.confidence === 'Sin recomendación' && !s.recommended), 'posible baja: nunca recomendada');
}
// ---------- Mercados de jugador de fútbol (datos FICTICIOS) ----------
{
  const base = { id: 'X', name: 'Ficticio', teamId: 'T', position: 'FW' as const, apps: 10, minutes: 900, goals: 3, assists: 1, yellow: 1, source: { name: 'ficticio', fetchedAt: '', verification: 'ficticio' as const } };
  ok(near(minutesIfPlays({ ...base, startProb: 1, minutesIfStart: 85 }).minutes, 85) && near(minutesIfPlays({ ...base, startProb: 0, minutesIfStart: 85 }).minutes, 20), 'minutos si juega: titular seguro = minutos de titular; suplente seguro = 20');
  const fds = buildDemoDataset(new Date('2026-12-02T10:00:00Z'));
  const a0 = analyze(fds);
  const ps = a0.selections.filter((x) => x.id.startsWith('PSOT:') && x.prob < 0.35).slice(0, 20);
  ok(ps.length >= 14, `mercados ficticios de tiros a puerta: ${ps.length} jugadores`);
  // Todos titulares salvo el último (suplente); el «mercado» ficticio (sin margen) es 1,6 × el modelo
  ps.forEach((x, i) => { const pl = fds.players.find((p) => p.id === x.playerId)!; pl.startProb = i === ps.length - 1 ? 0.2 : 0.9; pl.startProbEstimated = true; });
  const key = (x: { fixtureId: string; id: string }) => `${x.fixtureId}|${x.id}`;
  const want = new Set(ps.map(key));
  const s1 = analyze(fds).selections.filter((x) => want.has(key(x)));
  fds.odds = fds.odds.filter((q) => !q.selectionId.startsWith('PSOT:'));
  fds.odds.push(...s1.map((x) => ({ fixtureId: x.fixtureId, selectionId: x.id, price: +(1 / (1.15 * 1.6 * x.prob)).toFixed(3), bookmaker: 'Ficticia', fetchedAt: fds.generatedAt, verification: 'ficticio' as const, reference: true })));
  const a2 = analyze(fds);
  const s2 = a2.selections.filter((x) => want.has(key(x)));
  ok(a2.bias['jug|PSOT'] !== undefined && a2.bias['jug|PSOT'] < -0.3, `calibración de jugadores con el mercado (desplazamiento logit ${a2.bias['jug|PSOT']?.toFixed(2)})`);
  const small = s2.filter((x) => (x.rawProb ?? 1) < 0.15);
  ok(small.length > 0 && small.every((x) => x.prob < (x.rawProb as number) * 2), `la calibración no infla las probabilidades pequeñas (${small.length} casos)`);
  const bench = s2.find((x) => x.playerId === ps[ps.length - 1].playerId)!;
  ok(!bench.recommended && bench.confidence !== 'Media' && bench.confidence !== 'Alta', 'jugador con titularidad incierta: nunca recomendado');
}

// Liquidación automática del goleador con el registro partido a partido (datos FICTICIOS)
{
  const src = { name: 'ficticio', fetchedAt: '', verification: 'ficticio' as const };
  const mk = (id: string, logs: import('../types').FootLog[]) => ({ id, name: id, teamId: 'A', position: 'FW' as const, apps: 1, minutes: 90, goals: 0, assists: 0, yellow: 0, logs, source: src });
  const fx = { id: 'F', homeId: 'A', awayId: 'B', kickoff: '2026-11-29T15:00:00Z', status: 'finalizado', score: { home: 1, away: 0 } } as unknown as import('../types').Fixture;
  // G: marcó (registro sin tiros, como la Premier); N: no marcó, 3 tiros y 1 a puerta (LaLiga/Serie A); S: no jugó
  const players = [mk('G', [['2026-11-29T15:00:00Z', 'B', 1, 90, 1, 1, 0, 0]]), mk('N', [['2026-11-29T15:00:00Z', 'B', 1, 70, 1, 0, 0, 0, 3, 1]]), mk('S', [])];
  const entry = (pid: string, kind = 'PG') => ({ id: pid, key: pid, createdAt: '', phase: 'previa' as const, kind: 'simple' as const, status: 'descartada' as const, legs: [{ fixtureId: 'F', selectionId: `${kind}:${pid}` }], totalOdds: 2, jointProb: 0.5, stake: 1, demo: false, result: 'pendiente' as const }) as unknown as import('../types').HistoryEntry;
  ok(autoResult(entry('G'), [fx], players) === 'ganada' && autoResult(entry('N'), [fx], players) === 'perdida' && autoResult(entry('S'), [fx], players) === 'nula', 'goleador liquidado con el registro: marcó / no marcó / no jugó (nula)');
  ok(autoResult(entry('N', 'PSOT'), [fx], players) === 'ganada' && autoResult(entry('N', 'PSOT2'), [fx], players) === 'perdida' && autoResult(entry('N', 'PSH3'), [fx], players) === 'ganada' && autoResult(entry('S', 'PSH1'), [fx], players) === 'nula',
    'tiros liquidados con el registro (1+ a puerta sí, 2+ a puerta no, 3+ tiros sí, no jugó: nula)');
  ok(autoResult(entry('G', 'PSOT'), [fx], players) === undefined, 'sin tiros en el registro (Premier): la apuesta de tiros queda pendiente para liquidarla a mano');
  const carded = [mk('Y', [['2026-11-29T15:00:00Z', 'B', 1, 90, 1, 0, 1, 1]]), ...players];
  ok(autoResult(entry('Y', 'PC'), [fx], carded) === 'ganada' && autoResult(entry('N', 'PC'), [fx], carded) === 'perdida' && autoResult(entry('Y', 'PA'), [fx], carded) === 'ganada',
    'tarjeta y asistencia del jugador liquidadas con el registro');
}


// Combinada «con sentido» cuando nada supera los filtros de valor (selecciones FICTICIAS)
{
  const t0 = new Date('2026-12-05T15:00:00Z').getTime();
  const mk = (fx: string, odds: number, fair: number, prob: number, est: number) => ({
    id: '1X2:H', fixtureId: fx, fixtureLabel: fx, kickoff: new Date(t0).toISOString(), competition: 'PL', group: 'resultado', market: '1X2', label: `Gana ${fx}`,
    odds, fair, prob, estimated: est, ev: est * odds - 1, confidence: 'Baja', checks: [{ id: 3, label: '', critical: true, pass: true, detail: '' }], dataGaps: [],
  }) as unknown as import('./evaluate').EvaluatedSelection;
  const sel = [mk('A', 1.45, 0.66, 0.6, 0.63), mk('B', 1.5, 0.63, 0.58, 0.61), mk('C', 1.6, 0.6, 0.62, 0.6)];
  const c = buildCombo(sel, COMBO_DEFS[0], 'probabilidad', 0, t0 - 86400e3);
  ok(!c.noProposalReason && c.tier === 'sensata' && c.legs.length === 2, `sin valor esperado: combinada «con sentido» igualmente (@${c.totalOdds.toFixed(2)})`);
  ok(buildCombo(sel, COMBO_DEFS[0], 'valor', 0, t0 - 86400e3).noProposalReason !== undefined, 'el modo «valor» no relaja sus reglas');
  // Ligas secundarias: solo completan; nunca una combinada solo con ellas, y se prefieren las principales
  const sec = (fx: string, odds: number, fair: number) => ({ ...mk(fx, odds, fair, fair, fair), competition: 'NOR' }) as unknown as import('./evaluate').EvaluatedSelection;
  ok(buildCombo([sec('N1', 1.45, 0.66), sec('N2', 1.5, 0.64)], COMBO_DEFS[0], 'probabilidad', 0, t0 - 86400e3).noProposalReason !== undefined, 'nunca una combinada solo con ligas secundarias');
  const mixed = buildCombo([...sel, sec('N3', 1.45, 0.68)], COMBO_DEFS[0], 'probabilidad', 0, t0 - 86400e3);
  ok(!mixed.noProposalReason && mixed.legs.every((l) => l.competition === 'PL'), 'con partidos principales suficientes no se usan los secundarios');
  ok(!sensibleForCombos(mk('D', 2.2, 0.6, 0.6, 0.6)) && !sensibleForCombos(mk('E', 1.6, 0.6, 0.35, 0.5)) && !sensibleForCombos(mk('F', 2.5, 0.4, 0.5, 0.45)),
    'fuera: cuota descolgada (posible error), modelo en contra, o no favorito para el mercado');
}
// Cartera diaria (datos FICTICIOS): como mucho una apuesta por hueco, solo partidos sin empezar, 10 € cada una
{
  const now = new Date('2026-12-02T10:00:00Z').getTime();
  const day = [...new Set(an.selections.filter((s) => s.odds && new Date(s.kickoff).getTime() > now).map((s) => new Date(s.kickoff).toLocaleDateString('sv-SE')))].sort()[0];
  const { entries, missing } = dailyPicks(ds, an, day, now);
  const slots = entries.map((e) => e.daily!.slot);
  ok(new Set(slots).size === slots.length && slots.length + Object.keys(missing).length === 6, `cartera diaria: ${slots.length} apuesta(s) y ${Object.keys(missing).length} hueco(s) vacío(s), nunca dos por hueco`);
  ok(entries.every((e) => e.stake === (e.kind === 'simple' ? DAILY_STAKE_SIMPLE : DAILY_STAKE_COMBO) && e.key === `daily|${day}|${e.daily!.slot}` && e.legs.every((l) => new Date(l.kickoff).getTime() > now && l.group !== 'jugadores')),
    'cartera diaria: 20 € la simple y 5 € cada combinada, solo partidos sin empezar y mercados que se liquidan solos');
  const simple = entries.find((e) => e.kind === 'simple');
  const forced = !!simple?.daily?.note?.startsWith('Forzada');
  const offRange = !!simple?.daily?.note?.includes('fuera de rango');
  ok(!!simple && (offRange || (simple.totalOdds >= SIMPLE_ODDS[0] && simple.totalOdds <= SIMPLE_ODDS[1])) && (forced || simple.jointProb >= 0.48),
    `simple del día siempre presente, con cuota 1,50–1,90 (y ≥ 48 % si no es forzada)${simple ? ` (@${simple.totalOdds}, ${(simple.jointProb * 100).toFixed(0)} %${forced ? ', forzada' : ''})` : ' (hoy sin simple)'}`);
  // Si ninguna pasa los filtros de seguridad, se fuerza la más probable del rango
  const weak = an.selections.filter((s) => s.odds && new Date(s.kickoff).getTime() > now).map((s) => ({ ...s, odds: 1.7, fair: 0.3, estimated: 0.4 + (s.prob % 0.1), prob: 0.3 }));
  const ps = pickSingle(weak);
  ok('sel' in ps && !!ps.forced && ps.sel.odds === 1.7, 'simple forzada: si ninguna es segura, la más probable con cuota 1,50–1,90');
  // Combinadas ≈2/5/10 forzadas si nada pasa los filtros; ≈20/40 nunca se fuerzan
  const forcedCombo = buildCombo(weak, COMBO_DEFS[0], 'probabilidad', 0, now, day, true);
  const notForced = buildCombo(weak, COMBO_DEFS[4], 'probabilidad', 0, now, day, false);
  ok(!forcedCombo.noProposalReason && forcedCombo.tier === 'forzada' && !!notForced.noProposalReason, `combinada ≈2 forzada si nada pasa los filtros (@${forcedCombo.totalOdds.toFixed(2)}); la de ≈40 no se fuerza`);
  ok(FORCED_SLOTS.join() === 'simple,conservadora,equilibrada,intermedia,arriesgada,muy_arriesgada', 'huecos obligatorios: la simple y todas las combinadas');
  ok(COUNTED_SLOTS.join() === 'simple,conservadora,equilibrada' && inTracking('2026-12-10') && !inTracking('2026-12-09'),
    'balance del seguimiento: desde el 10/12 y solo la simple y las combinadas ≈2 y ≈5');
  // Reglas de la metodología: patas mínimas por cuota, sin empates, cuotas por pata ≤ 2,5 y poca repetición entre combinadas
  const combos = entries.filter((e) => e.kind === 'combinada');
  ok(combos.every((e) => { const d = COMBO_DEFS.find((x) => x.key === e.daily!.slot)!; return e.legs.length >= d.minLegs && e.legs.length <= maxLegsFor(d, 'forzada'); }), `patas acordes a la cuota (${combos.map((e) => `${e.daily!.slot}: ${e.legs.length}`).join(', ')})`);
  ok(entries.every((e) => e.legs.every((l) => l.selectionId !== '1X2:D')), 'sin empates en la cartera diaria');
  ok(combos.every((e) => e.legs.every((l) => l.odds <= 2.5)), 'ninguna pata con cuota mayor que 2,5');
  const usesCount = new Map<string, number>();
  for (const e of entries) for (const l of e.legs) usesCount.set(`${l.fixtureId}|${l.selectionId}`, (usesCount.get(`${l.fixtureId}|${l.selectionId}`) ?? 0) + 1);
  ok([...usesCount.values()].every((n) => n <= 3), `cada selección en como mucho 3 apuestas del día (máx. ${Math.max(0, ...usesCount.values())})`);
  const drawOnly = weak.map((s) => ({ ...s, id: '1X2:D' }));
  ok(!!buildCombo(drawOnly, COMBO_DEFS[0], 'probabilidad', 0, now, day, true).noProposalReason, 'ni forzando se mete un empate en una combinada');
  // Cuota aproximada: probabilidad estimada y margen de la casa; nunca para el 1X2 (ese tiene cuota real)
  const base0 = an.selections[0];
  const btts = withEstimatedOdds({ ...base0, id: 'BTTS:Y', family: 'BTTS', group: 'goles', odds: undefined, estimated: 0.6 });
  ok(!!btts && btts.oddsEstimated === true && btts.odds === 1.44 && withEstimatedOdds({ ...base0, odds: undefined }) === undefined && withEstimatedOdds({ ...base0, id: 'BTTS:Y', family: 'BTTS', group: 'goles', odds: undefined, estimated: 0.3 }) === undefined,
    `cuota aproximada de ambos marcan al 60 %: ${btts?.odds} (margen 15 %); ni para el 1X2 ni fuera de 1,15–2,50`);
  ok(combos.every((e) => e.legs.filter((l) => l.estOdds).length <= Math.ceil(e.legs.length / 2)) && (simple ? !simple.legs[0].estOdds : true),
    'como mucho la mitad de las patas con cuota aproximada; la simple siempre con cuota real');
  const far = pickSingle(weak.map((s, i) => ({ ...s, odds: i === 0 ? 2.05 : 3 })));
  ok('sel' in far && far.sel.odds === 2.05 && far.note.includes('fuera de rango'), 'simple forzada: sin nada en el rango, la de cuota más cercana');
  const later = dailyPicks(ds, an, day, now + 48 * 3600e3);
  ok(later.entries.length === 0 && Object.keys(later.missing).length === 6, 'cartera diaria: si ya han empezado todos los partidos, no se apuesta');
  // Combinada con una pata nula: se cobra sin ella
  const leg = (odds: number) => ({ fixtureId: 'x', fixtureLabel: 'x', kickoff: '', competition: 'PL' as const, selectionId: '1X2:H', group: '1X2', marketLabel: '', selectionLabel: '', odds, estimatedProb: 0.5, modelProb: 0.5, ev: 0, confidence: 'Media' });
  const c: HistoryEntry = { id: 'c', key: 'c', createdAt: '', phase: 'previa', kind: 'combinada', status: 'recomendada', legs: [leg(2), leg(1.5), leg(3)], totalOdds: 9, jointProb: 0.1, stake: 10, demo: false, result: 'ganada' };
  const po = payoutOdds(c, ['ganada', 'nula', 'ganada']);
  ok(po === 6 && profitOf({ ...c, settledOdds: po }) === 50, 'combinada con pata nula: cobra 10 € × 6 (2 × 3), beneficio +50 €');
}
// Mercados por partes, hándicap y tiros: liquidación (2-1, 0-1 al descanso, 14 y 12 tiros)
{
  const st = (id: string, ex = {}) => settleSelection(id, 2, 1, undefined, ex), x = { ht: { home: 0, away: 1 }, shots: { home: 14, away: 12 } };
  const exp: Record<string, string> = { 'H1:A': 'ganada', 'H1DC:1X': 'perdida', 'H1DC:12': 'ganada', '1H:0.5:O': 'ganada', '1H:1.5:O': 'perdida', '2H:1.5:O': 'ganada', 'WEH:H:Y': 'ganada', 'WEH:A:N': 'perdida', 'T1H:H:0.5:U': 'ganada', 'SHT:25.5:O': 'ganada', 'SHT:26.5:O': 'perdida', 'AH:-1.5:H': 'perdida', 'AH:-1.5:A': 'ganada' };
  ok(Object.entries(exp).every(([k, v]) => st(k, x) === v) && st('H1:A') === undefined && st('SHT:25.5:O') === undefined, 'mercados por partes, hándicap y tiros: se liquidan bien y, sin el dato, quedan pendientes');
  const ms = Object.values(an.models), p = (m: (typeof ms)[number], id: string) => m.selections.find((s) => s.id === id)!.prob;
  ok(ms.every((m) => Math.abs(p(m, 'H1:H') + p(m, 'H1:D') + p(m, 'H1:A') - 1) < 1e-6 && p(m, 'WEH:H:Y') > p(m, 'H1:H') && p(m, 'AH:-1.5:H') < p(m, '1X2:H') && p(m, 'AH:1.5:H') > p(m, 'DC:1X')), 'probabilidades por partes y de hándicap coherentes con el 1X2');
}
const h = buildDemoHistory(new Date('2026-12-02T10:00:00Z'));
const p = perf(h);
console.log(`historial demo: n=${p.n}, yield ${(p.yield * 100).toFixed(1)} %, acierto ${(p.hitRate * 100).toFixed(1)} %, Brier ${calibration(h).brier?.toFixed(3)}`);
if (fails) { console.error(`${fails} fallos`); process.exit(1); } else console.log('Todas las comprobaciones OK');

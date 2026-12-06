// Detección de cambios entre dos instantáneas consecutivas: cuotas, lesiones, alineaciones, horarios,
// resultados y value bets que aparecen o desaparecen.
import type { Analysis } from '../src/lib/evaluate';
import type { Availability, ChangeEvent, Dataset, Fixture } from '../src/types';

const ODDS_MOVE = 0.05; // movimiento mínimo de cuota para considerarlo un cambio (5 %)
const KEY_SELECTIONS = new Set(['1X2:H', '1X2:D', '1X2:A', 'OU:2.5:O', 'OU:2.5:U']);
const LABEL: Record<string, string> = { '1X2:H': '1', '1X2:D': 'X', '1X2:A': '2', 'OU:2.5:O': 'Más de 2.5', 'OU:2.5:U': 'Menos de 2.5' };

export function computeChanges(prev: Dataset | null, next: Dataset, prevAn: Analysis | null, nextAn: Analysis, at: string): ChangeEvent[] {
  if (!prev) return [];
  const out: ChangeEvent[] = [];
  let n = 0;
  const label = (fx: Fixture) => `${next.teams[fx.homeId]?.name ?? '?'} vs ${next.teams[fx.awayId]?.name ?? '?'}`;
  const push = (e: Omit<ChangeEvent, 'id' | 'at'>) => out.push({ id: `${at}-${n++}`, at, ...e });
  const prevFx = new Map(prev.fixtures.map((f) => [f.id, f]));

  for (const fx of next.fixtures) {
    const p = prevFx.get(fx.id);
    if (!p) continue;
    // Horario y estado
    if (p.kickoff !== fx.kickoff && fx.status !== 'finalizado')
      push({ type: 'horario', severity: 'importante', fixtureId: fx.id, fixtureLabel: label(fx), text: `Cambio de horario: ${fmt(p.kickoff)} → ${fmt(fx.kickoff)}` });
    if (p.status !== 'aplazado' && fx.status === 'aplazado')
      push({ type: 'horario', severity: 'importante', fixtureId: fx.id, fixtureLabel: label(fx), text: 'Partido aplazado' });
    if (p.status !== 'finalizado' && fx.status === 'finalizado' && fx.score)
      push({ type: 'resultado', severity: 'info', fixtureId: fx.id, fixtureLabel: label(fx), text: `Resultado final: ${fx.score.home}-${fx.score.away}` });
    // Alineaciones confirmadas
    for (const side of ['home', 'away'] as const) {
      const a = p.lineups?.[side], b = fx.lineups?.[side];
      if (b?.status === 'confirmada' && a?.status !== 'confirmada') {
        const team = next.teams[b.teamId]?.name ?? '';
        const doubts = next.availability.filter((x) => x.teamId === b.teamId && x.status !== 'no_disponible' && b.starters.includes(x.playerName));
        const out_ = next.availability.filter((x) => x.teamId === b.teamId && x.status === 'duda' && !b.starters.includes(x.playerName));
        const extra = [
          doubts.length ? `Titulares pese a estar en duda: ${doubts.map((x) => x.playerName).join(', ')}.` : '',
          out_.length ? `Fuera del XI (estaban en duda): ${out_.map((x) => x.playerName).join(', ')}.` : '',
        ].filter(Boolean).join(' ');
        push({ type: 'alineacion', severity: 'importante', fixtureId: fx.id, fixtureLabel: label(fx), text: `XI confirmado de ${team}${b.formation ? ` (${b.formation})` : ''}: ${b.starters.join(', ')}. ${extra}`.trim() });
      }
    }
  }

  // Cuotas: movimientos ≥ 5 % en los mercados principales
  // Solo cuotas de referencia: comparar casas distintas daría movimientos falsos
  const prevOdds = new Map(prev.odds.filter((o) => o.reference !== false).map((o) => [`${o.fixtureId}|${o.selectionId}`, o.price]));
  const moves = new Map<string, string[]>();
  for (const o of next.odds) {
    if (o.reference === false || !KEY_SELECTIONS.has(o.selectionId)) continue;
    const old = prevOdds.get(`${o.fixtureId}|${o.selectionId}`);
    if (old === undefined || Math.abs(o.price - old) / old < ODDS_MOVE) continue;
    moves.set(o.fixtureId, [...(moves.get(o.fixtureId) ?? []), `${LABEL[o.selectionId]} ${old.toFixed(2)} → ${o.price.toFixed(2)}`]);
  }
  for (const [fid, list] of moves) {
    const fx = next.fixtures.find((f) => f.id === fid);
    if (fx) push({ type: 'cuota', severity: 'info', fixtureId: fid, fixtureLabel: label(fx), text: `Movimiento de cuotas: ${list.join(' · ')}` });
  }
  const prevHasOdds = new Set(prev.odds.map((o) => o.fixtureId));
  const newOddsFx = [...new Set(next.odds.map((o) => o.fixtureId))].filter((f) => !prevHasOdds.has(f));
  if (newOddsFx.length) push({ type: 'cuota', severity: 'info', text: `Cuotas nuevas para ${newOddsFx.length} partido(s).` });

  // Lesiones / sanciones / dudas
  const key = (a: Availability) => `${a.teamId}|${a.playerName}`;
  const prevAv = new Map(prev.availability.map((a) => [key(a), a]));
  const nextAv = new Map(next.availability.map((a) => [key(a), a]));
  const nextFxOf = (teamId: string) => next.fixtures.filter((f) => f.status !== 'finalizado' && (f.homeId === teamId || f.awayId === teamId)).sort((a, b) => a.kickoff.localeCompare(b.kickoff))[0];
  if (next.coverage.injuries) {
    for (const [k, a] of nextAv) {
      const p = prevAv.get(k);
      const fx = nextFxOf(a.teamId);
      if (!p && prev.coverage.injuries)
        push({ type: 'lesion', severity: a.status === 'no_disponible' ? 'importante' : 'info', fixtureId: fx?.id, fixtureLabel: fx ? label(fx) : undefined, text: `Nueva ausencia: ${a.playerName} (${next.teams[a.teamId]?.name}) — ${a.detail} [${a.status.replace('_', ' ')}]` });
      else if (p && p.status !== a.status)
        push({ type: 'lesion', severity: 'importante', fixtureId: fx?.id, fixtureLabel: fx ? label(fx) : undefined, text: `${a.playerName}: ${p.status.replace('_', ' ')} → ${a.status.replace('_', ' ')}` });
    }
    // Retiradas de la lista: solo si el equipo juega en < 36 h (dentro de la ventana consultada)
    for (const [k, p] of prevAv) {
      if (nextAv.has(k)) continue;
      const fx = nextFxOf(p.teamId);
      if (fx && new Date(fx.kickoff).getTime() - Date.now() < 36 * 3600e3)
        push({ type: 'lesion', severity: 'info', fixtureId: fx.id, fixtureLabel: label(fx), text: `${p.playerName} ya no figura como baja/duda (${next.teams[p.teamId]?.name}).` });
    }
  }

  // Value bets que aparecen o desaparecen
  if (prevAn) {
    const rec = (an: Analysis) => new Map(an.selections.filter((s) => s.recommended).map((s) => [`${s.fixtureId}|${s.id}`, s]));
    const a = rec(prevAn), b = rec(nextAn);
    for (const [k, s] of b) if (!a.has(k)) push({ type: 'valor', severity: 'importante', fixtureId: s.fixtureId, fixtureLabel: s.fixtureLabel, text: `Nueva value bet: ${s.label} @${s.odds?.toFixed(2)} (VE ${((s.ev ?? 0) * 100).toFixed(1)} %, confianza ${s.confidence.toLowerCase()})` });
    for (const [k, s] of a) if (!b.has(k) && new Date(s.kickoff).getTime() > Date.now()) push({ type: 'valor', severity: 'info', fixtureId: s.fixtureId, fixtureLabel: s.fixtureLabel, text: `Deja de recomendarse: ${s.label} (antes @${s.odds?.toFixed(2)})` });
  }
  return out;
}

const fmt = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

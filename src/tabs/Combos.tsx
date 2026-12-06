import { useEffect, useMemo, useState } from 'react';
import { READ_ONLY, READ_ONLY_MSG } from '../env';
import { Card, CompBadge, ConfBadge, Seg, fmtDateTime } from '../components/ui';
import { buildCombo, COMBO_DEFS, comboDays, eligibleForCombos, finalizeCombo, isSecondaryLeg, legAlternatives, localDay, sensibleForCombos, type ComboMode, type ComboResult } from '../lib/combos';
import type { EvaluatedSelection } from '../lib/evaluate';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { legFromSelection, phaseOf, useApp } from '../state/store';

// "FC Barcelona vs Club Atlético de Madrid" → "Barcelona vs Atlético Madrid"
const shortFix = (label: string) => label.replace(/\b(FC|CF|AFC|SSC|RCD|Club|de F\u00fatbol|Hotspur|1\.)\s*/g, '').replace(/\s+de\s+/g, ' ').replace(/\s+/g, ' ').trim();
const optLabel = (s: EvaluatedSelection) => `${s.label} (${shortFix(s.fixtureLabel)}) @${fmtOdds(s.odds)} · p ${fmtPct(s.estimated, 0)} · VE ${fmtSignedPct(s.ev, 0)}`;

function ComboCard({ c: proposed, onNext, all }: { c: ComboResult; onNext: () => void; all: EvaluatedSelection[] }) {
  const { openSelection, addHistory, ds } = useApp();
  const [saved, setSaved] = useState<string>();
  // Patas elegidas por el usuario entre las alternativas; se reinicia al cambiar de propuesta (día, modo, variante)
  const [legs, setLegs] = useState<EvaluatedSelection[] | null>(null);
  useEffect(() => { setLegs(null); setSaved(undefined); }, [proposed]);
  const c = legs ? finalizeCombo(proposed, legs) : proposed;
  const edited = !!legs;
  // Para cada pata: la elegida + hasta 2 alternativas que respetan las reglas y la cuota objetivo
  const options = useMemo(() => c.legs.map((l, i) => [l, ...legAlternatives(c, i, all)]), [c, all]);
  const swap = (i: number, key: string) => {
    const pick = options[i].find((o) => o.fixtureId + o.id === key);
    if (!pick) return;
    setLegs(c.legs.map((l, j) => (j === i ? pick : l)));
    setSaved(undefined);
  };
  const save = async () => {
    if (!ds) return;
    const fxs = c.legs.map((l) => ds.fixtures.find((f) => f.id === l.fixtureId)!);
    const phase = fxs.map((f) => phaseOf(f)).sort()[0] ?? 'inicial';
    const key = `${ds.mode === 'demo' ? 'demo|' : ''}combo|${c.def.key}|${c.mode}${c.tier === 'sensata' ? '-sensata' : ''}|${c.legs.map((l) => l.fixtureId + ':' + l.id).sort().join(',')}`;
    const n = await addHistory([{ id: key, key, createdAt: new Date().toISOString(), phase, kind: 'combinada', status: 'recomendada', comboType: c.tier === 'sensata' ? `${c.def.label} (con sentido)` : c.def.label, comboMode: c.mode, legs: c.legs.map(legFromSelection), totalOdds: +c.totalOdds.toFixed(2), jointProb: c.jointProb, stake: 1, demo: ds.mode === 'demo', result: 'pendiente' }]);
    setSaved(n ? 'Guardada en seguimiento' : 'Ya estaba guardada');
  };
  return (
    <Card title={<span>{c.def.label} <span className="muted small">· cuota objetivo ≈ {c.def.target}</span></span>} right={
      c.noProposalReason ? <span className="badge b-sin">Sin propuesta</span> : (
        <div className="row">
          <span className="mono">Cuota total <b>{c.totalOdds.toFixed(2)}</b></span>
          <span className="mono">P. conjunta <b>{fmtPct(c.jointProb)}</b></span>
          <span className={`mono ${c.ev > 0 ? 'pos' : 'neg'}`}>VE {fmtSignedPct(c.ev)}</span>
          <ConfBadge c={c.confidence} />
          {c.tier === 'sensata' && <span className="badge b-media" title="Sin selecciones que superen hoy todos los filtros de valor: favoritos razonables en los que el modelo y el mercado coinciden">Con sentido</span>}
        </div>
      )}>
      {c.noProposalReason ? (
        <div className="muted">{c.noProposalReason}</div>
      ) : (
        <>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>#</th><th>Opciones</th><th>Partido</th><th>Mercado</th><th className="num">Cuota</th><th className="num">P. estimada</th><th>Justificación estadística</th><th>Justificación táctica</th><th>Riesgos</th><th>Conf.</th><th></th></tr></thead>
              <tbody>
                {c.legs.map((l, i) => (
                  <tr key={l.fixtureId + l.id}>
                    <td className="mono">{i + 1}</td>
                    <td style={{ minWidth: 190 }}>
                      {options[i].length > 1 ? (
                        <select value={l.fixtureId + l.id} onChange={(e) => swap(i, e.target.value)} aria-label={`Opciones para la selección ${i + 1}`} style={{ maxWidth: 260, fontSize: 12 }}>
                          {options[i].map((o, k) => <option key={o.fixtureId + o.id} value={o.fixtureId + o.id}>{k === 0 ? '● ' : ''}{optLabel(o)}</option>)}
                        </select>
                      ) : <span className="tiny muted">Sin alternativas que mantengan la cuota objetivo</span>}
                      {options[i].length > 1 && <div className="tiny muted">{options[i].length - 1} alternativa{options[i].length > 2 ? 's' : ''}</div>}
                    </td>
                    <td><CompBadge c={l.competition} /> {l.fixtureLabel}<div className="tiny muted">{fmtDateTime(l.kickoff)}{isSecondaryLeg(l) && <span title="Liga secundaria: solo entra para completar la cuota"> · relleno</span>}</div></td>
                    <td><b>{l.label}</b><div className="tiny muted">{l.market}</div></td>
                    <td className="num mono">{fmtOdds(l.odds)}</td>
                    <td className="num mono">{fmtPct(l.estimated)}<div className="tiny muted">VE {fmtSignedPct(l.ev)}</div></td>
                    <td className="small" style={{ maxWidth: 280 }}>{l.pros[0]?.text ?? l.rationaleStat.slice(0, 140)}</td>
                    <td className="small" style={{ maxWidth: 240 }}>{l.rationaleTactic.slice(0, 160)}</td>
                    <td className="small" style={{ maxWidth: 220 }}>{l.cons.find((x) => x.strong)?.text ?? l.cons[0]?.text ?? l.risks[0]}</td>
                    <td><ConfBadge c={l.confidence} /></td>
                    <td><button className="btn sm" onClick={() => openSelection(l)}>Analizar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="clean tiny muted" style={{ marginTop: 8 }}>{c.correlationNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          <div className="row spread" style={{ marginTop: 8 }}>
            <span className="tiny muted">
              Variante {c.variant % Math.max(1, c.alternatives) + 1} de {c.alternatives} combinaciones válidas distintas.
              {edited && <> · <b>Editada por ti</b> <button className="btn ghost sm" onClick={() => setLegs(null)}>Volver a la propuesta</button></>}
            </span>
            <div className="row">
              {saved && <span className="small pos">{saved}</span>}
              <button className="btn sm" onClick={onNext} disabled={c.alternatives <= 1}>Otra variante</button>
              <button className="btn sm" onClick={save} disabled={READ_ONLY && ds?.mode !== 'demo'} title={READ_ONLY && ds?.mode !== 'demo' ? READ_ONLY_MSG : undefined}>Guardar en seguimiento</button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

export function Combos() {
  const { selectionsFiltered, ds } = useApp();
  const [mode, setMode] = useState<ComboMode>('probabilidad');
  const [variants, setVariants] = useState<number[]>(COMBO_DEFS.map(() => 0));
  // Todas las selecciones de una combinada son del mismo día: por defecto hoy o el próximo día con partidos
  const days = useMemo(() => comboDays(selectionsFiltered), [selectionsFiltered]);
  const [dayPick, setDayPick] = useState<string>();
  const day = dayPick && days.includes(dayPick) ? dayPick : days[0];
  const combos = useMemo(() => COMBO_DEFS.map((d, i) => buildCombo(selectionsFiltered, d, mode, variants[i], Date.now(), day)), [selectionsFiltered, mode, variants, day]);
  // Una combinada a la vista: se elige la cuota objetivo en un desplegable (recordado en este navegador)
  const [targetKey, setTargetKey] = useState<string>(() => { try { return localStorage.getItem('fbi.comboTarget') || COMBO_DEFS[0].key; } catch { return COMBO_DEFS[0].key; } });
  const ti = Math.max(0, COMBO_DEFS.findIndex((d) => d.key === targetKey));
  const pickTarget = (k: string) => { setTargetKey(k); try { localStorage.setItem('fbi.comboTarget', k); } catch { /* sin almacenamiento */ } };
  const inDay = selectionsFiltered.filter((s) => !day || localDay(s.kickoff) === day);
  const pool = inDay.filter((s) => eligibleForCombos(s, mode)).length;
  const poolSens = inDay.filter((s) => sensibleForCombos(s)).length;
  const dayLabel = (d: string) => {
    const today = localDay(new Date().toISOString()), tomorrow = localDay(new Date(Date.now() + 86400e3).toISOString());
    const nice = new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
    return d === today ? `Hoy (${nice})` : d === tomorrow ? `Mañana (${nice})` : nice;
  };
  if (!ds) return null;
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Constructor de combinadas</h1><div className="muted small">Elige el día y la cuota objetivo (2 · 5 · 10 · 20 · 40). Nunca se fuerza una selección para llegar al objetivo.</div></div>
        <div className="row">
          {days.length > 0 && (
            <select value={day} onChange={(e) => { setDayPick(e.target.value); setVariants(COMBO_DEFS.map(() => 0)); }} aria-label="Día de las combinadas">
              {days.map((d) => <option key={d} value={d}>{dayLabel(d)}</option>)}
            </select>
          )}
          <select value={COMBO_DEFS[ti].key} onChange={(e) => pickTarget(e.target.value)} aria-label="Cuota objetivo">
            {COMBO_DEFS.map((d, i) => <option key={d.key} value={d.key}>Cuota ≈ {d.target} · {d.label}{combos[i].noProposalReason ? ' (sin propuesta)' : ` (@${combos[i].totalOdds.toFixed(2)})`}</option>)}
          </select>
          <Seg value={mode} onChange={(m) => { setMode(m); setVariants(COMBO_DEFS.map(() => 0)); }} options={[{ v: 'probabilidad', l: 'Mayor probabilidad' }, { v: 'valor', l: 'Mayor valor esperado' }]} />
          <button className="btn primary" onClick={() => setVariants((v) => v.map((x, j) => (j === ti ? x + 1 : x)))}>↻ Generar otra combinada</button>
        </div>
      </div>
      <div className="banner info small">
        <div>
          <b>{mode === 'probabilidad' ? 'Mayor probabilidad' : 'Mayor valor esperado'}:</b>{' '}
          {mode === 'probabilidad'
            ? 'maximiza la probabilidad conjunta para la cuota objetivo. Admite patas con VE ligeramente negativo (≥ −3 %): son combinadas más probables, no necesariamente rentables. Si ese día nada supera todos los filtros, propone una combinada «con sentido»: favoritos según el mercado (≥ 45 % sin margen) que el modelo no contradice, sin exigir valor esperado y sin cuotas descolgadas.'
            : 'maximiza el valor esperado conjunto; solo admite patas con VE > +2 %. Son menos probables pero, si el modelo está bien calibrado, más rentables a largo plazo.'}
          {' '}En cada selección puedes elegir entre la propuesta (●) y hasta 2 alternativas que cumplen las mismas reglas y mantienen la cuota cerca del objetivo; los totales se recalculan al momento. Reglas: todas las selecciones del mismo día{day ? ` (${dayLabel(day).toLowerCase()})` : ''}, confianza media o alta, sin fallos críticos de calidad, sin lagunas de información, una selección por partido, máx. 3 del mismo tipo de mercado (salvo 1X2) y máx. 2 de jugador. Los partidos de ligas secundarias (Noruega: Viking y Bodø/Glimt; Portugal, Países Bajos y Turquía: sus grandes) solo entran para completar la cuota y siempre con al menos una selección de una liga principal. Selecciones elegibles ese día: <b>{pool}</b>{mode === 'probabilidad' && <> · con sentido: <b>{poolSens}</b></>}.
        </div>
      </div>
      <ComboCard key={combos[ti].def.key} c={combos[ti]} all={selectionsFiltered} onNext={() => setVariants((v) => v.map((x, j) => (j === ti ? x + 1 : x)))} />
      <div className="tiny muted">La probabilidad conjunta multiplica las probabilidades estimadas asumiendo independencia entre partidos distintos. Una confianza alta no garantiza el acierto; las combinadas acumulan el margen de la casa en cada pata.</div>
    </div>
  );
}

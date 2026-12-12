// Piezas compartidas entre pestañas: tarjeta de partido, análisis individual de selección, tabla de selecciones.
import { useEffect, useState } from 'react';
import { isUsableBook } from '../lib/evaluate';
import { READ_ONLY, READ_ONLY_MSG } from '../env';
import type { EvaluatedSelection } from '../lib/evaluate';
import { fairPower, fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { phaseOf, useApp, legFromSelection } from '../state/store';
import type { Fixture } from '../types';
import { CompBadge, ConfBadge, Crest, fmtDateTime, fmtDay, fmtTime, Meter, ProbBar, SortTable, SourceLine, type Col } from './ui';

export function MatchCard({ fx }: { fx: Fixture }) {
  const { ds, analysis, nav } = useApp();
  if (!ds) return null;
  const h = ds.teams[fx.homeId], a = ds.teams[fx.awayId];
  const m = analysis?.models[fx.id];
  // Sin modelo: probabilidad 1X2 del mercado, quitando el margen de la cuota de referencia
  const q1 = (k: string) => ds.odds.find((o) => o.fixtureId === fx.id && o.selectionId === `1X2:${k}` && o.reference !== false)?.price;
  const market = !m && q1('H') && q1('D') && q1('A') ? fairPower([q1('H')!, q1('D')!, q1('A')!]) : undefined;
  const best = (analysis?.byFixture[fx.id] ?? []).filter((s) => s.recommended).sort((x, y) => (y.ev ?? 0) - (x.ev ?? 0))[0];
  return (
    <div className="match-card" onClick={() => nav(`partidos/${fx.id}`)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`partidos/${fx.id}`)}>
      <div className="row spread">
        <CompBadge c={fx.competition} />
        <span className="small muted mono">{fmtDay(fx.kickoff)} · {fmtTime(fx.kickoff)}</span>
      </div>
      <div className="teams">
        <span className="t"><Crest team={h} /> {h?.name}</span>
        <span className="muted mono small">{fx.score ? `${fx.score.home}-${fx.score.away}` : 'vs'}</span>
        <span className="t r">{a?.name} <Crest team={a} /></span>
      </div>
      {m ? <ProbBar h={m.probs.H} d={m.probs.D} a={m.probs.A} />
        : market ? <div><ProbBar h={market[0]} d={market[1]} a={market[2]} /><div className="tiny muted">Sin modelo (falta historial de algún equipo): probabilidades del mercado sin margen</div></div>
        : <span className="small muted">{fx.status === 'finalizado' ? 'Finalizado' : 'Sin modelo (datos insuficientes)'}</span>}
      <div className="row spread small">
        <span className="muted">
          {m && <>{m.usesXg ? 'xG esperado' : 'Goles esperados'} <span className="mono">{m.lambdaH.toFixed(2)}–{m.lambdaA.toFixed(2)}</span></>}
        </span>
        <span className="row gap-s">
          {fx.lineups?.home.status === 'confirmada' ? <span className="badge b-alta">XI confirmado</span> : fx.lineups?.home.status === 'probable' ? <span className="badge b-media">XI probable</span> : <span className="badge b-neutral">Sin XI</span>}
          {best && <span className="badge b-blue">Valor: {best.label}</span>}
        </span>
      </div>
    </div>
  );
}

export function selectionCols(opts: { showMatch?: boolean } = {}): Col<EvaluatedSelection>[] {
  const cols: Col<EvaluatedSelection>[] = [];
  if (opts.showMatch) cols.push({ key: 'match', label: 'Partido', value: (s) => s.kickoff, render: (s) => <span><CompBadge c={s.competition} /> {s.fixtureLabel}<div className="tiny muted">{fmtDateTime(s.kickoff)}</div></span> });
  cols.push(
    { key: 'market', label: 'Mercado', value: (s) => s.market, render: (s) => <span>{s.market}<div className="tiny muted">{s.label}</div></span> },
    { key: 'odds', label: 'Cuota', num: true, value: (s) => s.odds, render: (s) => fmtOdds(s.odds) },
    { key: 'implied', label: 'P. implícita', num: true, value: (s) => s.implied, render: (s) => fmtPct(s.implied), title: '1 / cuota (incluye margen)' },
    { key: 'fair', label: 'P. mercado s/margen', num: true, value: (s) => s.fair, render: (s) => fmtPct(s.fair), title: 'Probabilidad de mercado tras eliminar el margen' },
    { key: 'model', label: 'P. modelo', num: true, value: (s) => s.prob, render: (s) => fmtPct(s.prob) },
    { key: 'est', label: 'P. estimada', num: true, value: (s) => s.estimated, render: (s) => <b>{fmtPct(s.estimated)}</b>, title: 'Mezcla modelo/mercado ponderada por calidad de datos' },
    { key: 'edge', label: 'Dif.', num: true, value: (s) => s.edge, render: (s) => <span className={(s.edge ?? 0) > 0 ? 'pos' : 'neg'}>{fmtSignedPct(s.edge)}</span>, title: 'Probabilidad estimada − implícita' },
    { key: 'ev', label: 'VE', num: true, value: (s) => s.ev, render: (s) => <span className={(s.ev ?? 0) > 0 ? 'pos' : 'neg'}>{fmtSignedPct(s.ev)}</span>, title: 'Valor esperado = p × cuota − 1' },
    { key: 'conf', label: 'Confianza', value: (s) => s.confidenceScore, render: (s) => <ConfBadge c={s.confidence} score={s.confidenceScore} /> },
  );
  return cols;
}

export function SelectionModal() {
  const { selected: s, openSelection, ds, addHistory, analysis } = useApp();
  const [savedMsg, setSavedMsg] = useState<string>();
  const [myOdds, setMyOdds] = useState('');
  useEffect(() => { setSavedMsg(undefined); setMyOdds(''); }, [s]);
  if (!s || !ds) return null;
  const fx = ds.fixtures.find((f) => f.id === s.fixtureId);
  const m = analysis?.models[s.fixtureId];
  const save = async () => {
    if (!fx) return;
    const phase = phaseOf(fx);
    const key = `${ds.mode === 'demo' ? 'demo|' : ''}${s.fixtureId}|${s.id}|${phase}|manual`;
    const n = await addHistory([{ id: key, key, createdAt: new Date().toISOString(), phase, kind: 'simple', status: s.recommended ? 'recomendada' : 'descartada', discardReason: s.recommended ? undefined : s.discardReason ?? 'Registrada manualmente sin cumplir criterios', legs: [legFromSelection(s)], totalOdds: s.odds ?? 0, jointProb: s.estimated, stake: 1, demo: ds.mode === 'demo', result: 'pendiente' }]);
    setSavedMsg(n ? 'Registrada en el seguimiento (no podrá modificarse).' : 'Ya estaba registrada para esta fase.');
  };
  return (
    <div className="modal-bg" onClick={() => openSelection(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="row spread" style={{ marginBottom: 12 }}>
          <div>
            <div className="row gap-s"><CompBadge c={s.competition} /><span className="small muted">{fmtDateTime(s.kickoff)}</span>{ds.mode === 'demo' && <span className="badge b-demo">FICTICIO</span>}</div>
            <h2 style={{ marginTop: 6 }}>{s.label}</h2>
            <div className="muted">{s.market} · {s.fixtureLabel}</div>
          </div>
          <div className="row">
            <ConfBadge c={s.confidence} score={s.confidenceScore} />
            <button className="btn" onClick={() => openSelection(null)} aria-label="Cerrar">✕</button>
          </div>
        </div>
        <div className="grid g4" style={{ marginBottom: 14 }}>
          <div className="kpi"><div className="l">Cuota ({s.bookmaker ?? 'sin cuota'})</div><div className="v">{fmtOdds(s.odds)}</div>{s.openingPrice && <div className="tiny muted">Apertura {s.openingPrice.toFixed(2)}</div>}</div>
          <div className="kpi"><div className="l">P. implícita / sin margen</div><div className="v">{fmtPct(s.implied)}</div><div className="tiny muted">Sin margen: {fmtPct(s.fair)}{s.margin !== undefined && ` · margen ${(s.margin * 100).toFixed(1)} %`}</div></div>
          <div className="kpi"><div className="l">P. modelo → estimada</div><div className="v">{fmtPct(s.estimated)}</div><div className="tiny muted">Modelo {fmtPct(s.prob)} · peso {Math.round(s.modelWeight * 100)} %</div></div>
          <div className="kpi"><div className="l">Valor esperado</div><div className={`v ${(s.ev ?? 0) > 0 ? 'pos' : 'neg'}`}>{fmtSignedPct(s.ev)}</div><div className="tiny muted">{s.isValue ? (s.recommended ? 'Recomendada' : `Descartada: ${s.discardReason}`) : s.odds ? 'Sin valor' : 'Sin cuota de Winamax en los datos'}</div></div>
        </div>
        <BookTable s={s} myOdds={myOdds} setMyOdds={setMyOdds} />
        <div className="grid g2">
          <div className="stack">
            <div><h4>Justificación estadística</h4><p>{s.rationaleStat}</p></div>
            <div><h4>Justificación táctica</h4><p>{s.rationaleTactic}</p></div>
            <div className="grid g2">
              <div><h4>A favor</h4><ul className="clean args">{s.pros.length ? s.pros.map((p, i) => <li key={i}>{p.text}</li>) : <li className="muted">Sin argumentos destacados.</li>}</ul></div>
              <div><h4>En contra</h4><ul className="clean args">{s.cons.map((p, i) => <li key={i} style={{ color: p.strong ? 'var(--bad)' : undefined }}>{p.text}</li>)}</ul></div>
            </div>
            <div><h4>Riesgos</h4><ul className="clean">{s.risks.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
            {s.fairMethod && <div className="tiny muted">Eliminación de margen: {s.fairMethod}.</div>}
          </div>
          <div className="stack">
            <div>
              <h4>Control de calidad</h4>
              {s.checks.map((c) => (
                <div key={c.id} className="check">
                  <span>{c.pass === null ? '➖' : c.pass ? '✅' : c.critical ? '⛔' : '⚠️'}</span>
                  <div><b>{c.id}. {c.label}</b>{c.critical && <span className="tiny muted"> (crítico)</span>}<div className="small muted">{c.detail}</div></div>
                </div>
              ))}
            </div>
            <div>
              <h4>Factores de confianza ({s.confidenceScore}/100)</h4>
              {s.confidenceFactors.map((f) => (
                <div key={f.label} style={{ marginBottom: 6 }}>
                  <div className="row spread small"><span>{f.label}</span><span className="mono">{Math.round(f.value * 100)}</span></div>
                  <Meter v={f.value} color={f.value > 0.75 ? 'var(--good)' : f.value > 0.5 ? 'var(--mid)' : 'var(--bad)'} />
                </div>
              ))}
              <div className="tiny muted">La confianza mide la solidez de la estimación, no la probabilidad de acierto.</div>
            </div>
          </div>
        </div>
        {m?.notes.length ? <div className="banner info" style={{ marginTop: 12 }}><div>{m.notes.map((n, i) => <div key={i} className="small">{n}</div>)}</div></div> : null}
        <div className="row spread" style={{ marginTop: 14 }}>
          {fx && <SourceLine s={fx.sources[0]} />}
          {savedMsg && <span className="small pos">{savedMsg}</span>}
          <button className="btn" onClick={save} disabled={!s.odds || (READ_ONLY && ds.mode !== 'demo')} title={READ_ONLY && ds.mode !== 'demo' ? READ_ONLY_MSG : undefined}>Registrar en seguimiento</button>
        </div>
      </div>
    </div>
  );
}

export function SelectionTable({ rows, showMatch, max = 40, initialSort = 'ev' }: { rows: EvaluatedSelection[]; showMatch?: boolean; max?: number; initialSort?: string }) {
  const { openSelection } = useApp();
  return <SortTable rows={rows} cols={selectionCols({ showMatch })} initialSort={initialSort} rowKey={(s) => s.fixtureId + s.id} onRow={openSelection} max={max} />;
}

/** Cuotas de todas las casas para una selección + cuota propia (p. ej. bet365 o bwin, que no tienen API). */
function BookTable({ s, myOdds, setMyOdds }: { s: EvaluatedSelection; myOdds: string; setMyOdds: (v: string) => void }) {
  const { ds } = useApp();
  if (!ds) return null;
  const all = ds.odds.filter((o) => o.fixtureId === s.fixtureId && o.selectionId === s.id);
  // Solo las casas con las que apuestas; la de referencia (si es otra) se menciona aparte
  const quotes = all.filter((o) => isUsableBook(ds, o.bookmaker)).sort((a, b) => b.price - a.price);
  const ref = all.find((o) => o.reference !== false && !isUsableBook(ds, o.bookmaker));
  // Cuota mínima para que la apuesta tenga valor (VE ≥ +2 %) con la probabilidad estimada
  const minOdds = s.estimated > 0 ? 1.02 / s.estimated : undefined;
  const mine = Number(myOdds.replace(',', '.'));
  const mineOk = mine > 1;
  return (
    <div style={{ marginBottom: 14 }}>
      <h4>Cuotas por casa</h4>
      {quotes.length ? (
        <div className="tbl-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
          <table>
            <thead><tr><th>Casa</th><th className="num">Cuota</th><th className="num">P. implícita</th><th className="num">VE con p. estimada</th><th></th></tr></thead>
            <tbody>
              {quotes.map((q) => {
                const ev = s.estimated * q.price - 1;
                return (
                  <tr key={q.bookmaker}>
                    <td>{q.bookmaker}</td>
                    <td className="num mono"><b>{q.price.toFixed(2)}</b></td>
                    <td className="num mono">{fmtPct(1 / q.price)}</td>
                    <td className={`num mono ${ev > 0.02 ? 'pos' : ev < 0 ? 'neg' : ''}`}>{fmtSignedPct(ev)}</td>
                    <td className="small">

                      {q.bookmaker === s.bookmaker && <span className="badge b-alta">casa elegida</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <div className="small muted">Winamax no publica este mercado en The Odds API (solo da el 1X2): mira la cuota en Winamax y escríbela abajo.</div>}
      {s.fairMethod && <div className="tiny muted" style={{ marginTop: 4 }}>Probabilidad justa del mercado: {s.fair !== undefined ? fmtPct(s.fair) : '—'} · {s.fairMethod}{ref ? ` (cuota de referencia ${ref.price.toFixed(2)}; solo se usa para calcular la probabilidad justa)` : ''}.</div>}
      <div className="row small" style={{ marginTop: 8 }}>
        <label htmlFor="my-odds">Tu cuota en Winamax:</label>
        <input id="my-odds" inputMode="decimal" placeholder="p. ej. 2.10" value={myOdds} onChange={(e) => setMyOdds(e.target.value)} style={{ width: 90 }} />
        {mineOk && <span>P. implícita <b className="mono">{fmtPct(1 / mine)}</b> · VE <b className={`mono ${s.estimated * mine - 1 > 0.02 ? 'pos' : 'neg'}`}>{fmtSignedPct(s.estimated * mine - 1)}</b>{s.estimated * mine - 1 > 0.02 ? ' · tiene valor' : ' · sin valor'}</span>}
        {minOdds && <span className="muted">Cuota mínima con valor (VE ≥ +2 %): <b className="mono">{minOdds.toFixed(2)}</b></span>}
      </div>
      <div className="tiny muted">La cuota de Winamax es la de su web española cuando está disponible; si no, la de la francesa, que suele ser algo más baja. Si en tu Winamax ves otra, escríbela arriba para ver su valor.</div>
    </div>
  );
}

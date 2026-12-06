import { useMemo, useState } from 'react';
import { READ_ONLY, READ_ONLY_MSG } from '../env';
import { Card, CompBadge, ConfBadge, Kpi, Pending, Seg, SortTable, fmtDateTime, type Col } from '../components/ui';
import { CONF_ORDER, type EvaluatedSelection } from '../lib/evaluate';
import type { MarketGroup } from '../lib/model';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { legFromSelection, phaseOf, useApp } from '../state/store';

export function ValueBets() {
  const { selectionsFiltered, openSelection, ds, addHistory } = useApp();
  const [view, setView] = useState<'recomendadas' | 'descartadas' | 'todas'>('recomendadas');
  const [group, setGroup] = useState<MarketGroup | 'ALL'>('ALL');
  const [minEv, setMinEv] = useState(2);
  const [minConf, setMinConf] = useState<'Baja' | 'Media' | 'Alta'>('Media');
  const [msg, setMsg] = useState<string>();
  const all = useMemo(() => selectionsFiltered.filter((s) => s.isValue), [selectionsFiltered]);
  const rows = useMemo(() => all.filter((s) =>
    (view === 'todas' || (view === 'recomendadas' ? s.recommended : !s.recommended)) && (group === 'ALL' || s.group === group) && (s.ev ?? 0) * 100 >= minEv &&
    (view !== 'recomendadas' || CONF_ORDER.indexOf(s.confidence) >= CONF_ORDER.indexOf(minConf))), [all, view, group, minEv, minConf]);
  if (!ds) return null;
  const cols: Col<EvaluatedSelection>[] = [
    { key: 'match', label: 'Partido', value: (s) => s.kickoff, render: (s) => <span><CompBadge c={s.competition} /> {s.fixtureLabel}<div className="tiny muted">{fmtDateTime(s.kickoff)}</div></span> },
    { key: 'mk', label: 'Mercado', value: (s) => s.market, render: (s) => <span><b>{s.label}</b><div className="tiny muted">{s.market}</div></span> },
    { key: 'odds', label: 'Cuota', num: true, value: (s) => s.odds, render: (s) => fmtOdds(s.odds) },
    { key: 'imp', label: 'P. implícita', num: true, value: (s) => s.implied, render: (s) => fmtPct(s.implied) },
    { key: 'est', label: 'P. estimada', num: true, value: (s) => s.estimated, render: (s) => <b>{fmtPct(s.estimated)}</b> },
    { key: 'edge', label: 'Diferencia', num: true, value: (s) => s.edge, render: (s) => <span className="pos">{fmtSignedPct(s.edge)}</span> },
    { key: 'ev', label: 'VE', num: true, value: (s) => s.ev, render: (s) => <b className="pos">{fmtSignedPct(s.ev)}</b> },
    { key: 'pro', label: 'A favor', render: (s) => <span className="small">{s.pros.slice(0, 2).map((p) => p.text).join(' ') || '—'}</span> },
    { key: 'con', label: 'En contra', render: (s) => <span className="small" style={{ color: s.cons.some((c) => c.strong) ? 'var(--bad)' : undefined }}>{(s.cons.find((c) => c.strong) ?? s.cons[0])?.text}</span> },
    { key: 'conf', label: 'Confianza', value: (s) => s.confidenceScore, render: (s) => <span><ConfBadge c={s.confidence} score={s.confidenceScore} />{s.discardReason && <div className="tiny muted">{s.discardReason}</div>}</span> },
  ];
  const record = async () => {
    const entries = rows.filter((s) => s.odds).map((s) => {
      const fx = ds.fixtures.find((f) => f.id === s.fixtureId)!;
      const phase = phaseOf(fx);
      const key = `${ds.mode === 'demo' ? 'demo|' : ''}${s.fixtureId}|${s.id}|${phase}`;
      return { id: key, key, createdAt: new Date().toISOString(), phase, kind: 'simple' as const, status: s.recommended ? 'recomendada' as const : 'descartada' as const, discardReason: s.discardReason, legs: [legFromSelection(s)], totalOdds: s.odds!, jointProb: s.estimated, stake: 1, demo: ds.mode === 'demo', result: 'pendiente' as const };
    });
    const n = await addHistory(entries);
    setMsg(`${n} nuevas predicciones registradas (${entries.length - n} ya existían).`);
  };
  const rec = all.filter((s) => s.recommended);
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Value bets</h1><div className="muted small">Selecciones donde la probabilidad estimada supera la implícita de la cuota. Probable ≠ rentable.</div></div>
        <button className="btn" onClick={record} disabled={!rows.length || (READ_ONLY && ds.mode !== 'demo')} title={READ_ONLY && ds.mode !== 'demo' ? READ_ONLY_MSG : undefined}>Registrar visibles en seguimiento</button>
      </div>
      {msg && <div className="banner info small">{msg}</div>}
      {!ds.coverage.odds && <Pending>Sin fuente de cuotas no se puede calcular valor esperado.</Pending>}
      <div className="grid g4">
        <Kpi label="Con valor (VE > +2 %)" value={all.length} />
        <Kpi label="Recomendadas" value={rec.length} sub="Confianza media/alta y sin fallos críticos" />
        <Kpi label="Descartadas" value={all.length - rec.length} sub="Valor aparente, pero datos insuficientes o riesgo" />
        <Kpi label="VE medio recomendadas" value={rec.length ? fmtSignedPct(rec.reduce((a, s) => a + (s.ev ?? 0), 0) / rec.length) : '—'} />
      </div>
      <Card title={`${rows.length} selecciones`} right={
        <div className="row">
          <Seg value={view} onChange={setView} options={[{ v: 'recomendadas', l: 'Recomendadas' }, { v: 'descartadas', l: 'Descartadas' }, { v: 'todas', l: 'Todas' }]} />
          <select value={group} onChange={(e) => setGroup(e.target.value as MarketGroup | 'ALL')} aria-label="Tipo de mercado">
            <option value="ALL">Todos los mercados</option><option value="resultado">Resultado</option><option value="goles">Goles</option><option value="corneres">Córneres</option><option value="tarjetas">Tarjetas</option><option value="jugadores">Jugadores</option>
          </select>
          <label className="small row gap-s">VE mín. <input type="number" value={minEv} min={0} max={50} step={1} onChange={(e) => setMinEv(Number(e.target.value))} style={{ width: 60 }} />%</label>
          {view === 'recomendadas' && <select value={minConf} onChange={(e) => setMinConf(e.target.value as 'Baja' | 'Media' | 'Alta')} aria-label="Confianza mínima"><option value="Media">Confianza ≥ media</option><option value="Alta">Solo alta</option></select>}
        </div>
      }>
        <SortTable rows={rows} cols={cols} initialSort="ev" rowKey={(s) => s.fixtureId + s.id} onRow={openSelection} max={50} />
        <div className="tiny muted" style={{ marginTop: 8 }}>
          Probabilidad implícita = 1 / cuota. VE = probabilidad estimada × cuota − 1. La probabilidad estimada ya descuenta el margen de la casa (método de potencia) y se mezcla con el mercado para no sobreestimar la ventaja. Grandes discrepancias modelo-mercado se marcan como argumento en contra.
        </div>
      </Card>
    </div>
  );
}

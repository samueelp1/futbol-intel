import { useMemo, useState } from 'react';
import { DailyLedger } from './DailyLedger';
import { READ_ONLY } from '../env';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CompBadge, Kpi, Seg, SortTable, fmtDateTime, type Col } from '../components/ui';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { calibration, cumulativeProfit, groupPerf, perf, profitOf, type Perf } from '../lib/tracking';
import { useApp } from '../state/store';
import { COMPETITIONS, type BetResult, type HistoryEntry } from '../types';

function SettleControl({ e }: { e: HistoryEntry }) {
  const { settle } = useApp();
  const [r, setR] = useState<Exclude<BetResult, 'pendiente'>>('ganada');
  const [c, setC] = useState('');
  return (
    <span className="row gap-s" onClick={(ev) => ev.stopPropagation()}>
      <select value={r} onChange={(x) => setR(x.target.value as Exclude<BetResult, 'pendiente'>)} style={{ padding: '3px 6px' }}><option value="ganada">Ganada</option><option value="perdida">Perdida</option><option value="nula">Nula</option></select>
      <input placeholder="Cuota cierre" value={c} onChange={(x) => setC(x.target.value)} style={{ width: 90, padding: '3px 6px' }} />
      <button className="btn sm" onClick={() => { if (confirm('La liquidación es definitiva y no podrá modificarse. ¿Continuar?')) settle(e.id, r, c ? Number(c.replace(',', '.')) : undefined); }}>Liquidar</button>
    </span>
  );
}

const perfCols = (label: string): Col<{ key: string; perf: Perf }>[] => [
  { key: 'k', label, value: (r) => r.key, render: (r) => (COMPETITIONS[r.key as keyof typeof COMPETITIONS] ? <CompBadge c={r.key as keyof typeof COMPETITIONS} /> : <span style={{ textTransform: 'capitalize' }}>{r.key}</span>) },
  { key: 'n', label: 'Apuestas', num: true, value: (r) => r.perf.n },
  { key: 'set', label: 'Liquidadas', num: true, value: (r) => r.perf.settled },
  { key: 'hit', label: 'Acierto', num: true, value: (r) => r.perf.hitRate, render: (r) => fmtPct(r.perf.hitRate) },
  { key: 'pe', label: 'P. media est.', num: true, value: (r) => r.perf.avgEstimated, render: (r) => fmtPct(r.perf.avgEstimated) },
  { key: 'odds', label: 'Cuota media', num: true, value: (r) => r.perf.avgOdds, render: (r) => r.perf.avgOdds.toFixed(2) },
  { key: 'pr', label: 'Beneficio (u)', num: true, value: (r) => r.perf.profit, render: (r) => <span className={r.perf.profit >= 0 ? 'pos' : 'neg'}>{r.perf.profit.toFixed(2)}</span> },
  { key: 'y', label: 'Yield', num: true, value: (r) => r.perf.yield, render: (r) => <span className={r.perf.yield >= 0 ? 'pos' : 'neg'}>{fmtSignedPct(r.perf.yield)}</span> },
  { key: 'clv', label: 'CLV', num: true, value: (r) => r.perf.clv, render: (r) => fmtSignedPct(r.perf.clv) },
];

function ModelStats() {
  const { history, historyBackend, loadDemoHistory, clearDemoHistory, ds } = useApp();
  const [demo, setDemo] = useState(ds?.mode === 'demo');
  const [kind, setKind] = useState<'todas' | 'simple' | 'combinada'>('todas');
  const [status, setStatus] = useState<'recomendada' | 'descartada' | 'todas'>('recomendada');
  const [bank, setBank] = useState(100);
  const entries = useMemo(() => history.filter((e) => !e.daily && (demo ? e.demo : !e.demo) && (kind === 'todas' || e.kind === kind) && (status === 'todas' || e.status === status)), [history, demo, kind, status]);
  const p = perf(entries);
  const cal = calibration(entries.filter((e) => e.kind === 'simple'));
  const cum = cumulativeProfit(entries);
  const byComp = groupPerf(entries.filter((e) => e.kind === 'simple'), (e) => e.legs[0]?.competition ?? '—');
  const byMarket = groupPerf(entries.filter((e) => e.kind === 'simple'), (e) => e.legs[0]?.group ?? '—');
  const byCombo = groupPerf(entries.filter((e) => e.kind === 'combinada'), (e) => `${e.comboType ?? '—'} (${e.comboMode ?? '—'})`);
  const byPhase = groupPerf(entries, (e) => e.phase);
  const discarded = perf(history.filter((e) => !e.daily && (demo ? e.demo : !e.demo) && e.status === 'descartada'));
  const worst = [...byMarket].filter((x) => x.perf.settled >= 10).sort((a, b) => (a.perf.hitRate - a.perf.avgEstimated) - (b.perf.hitRate - b.perf.avgEstimated)).slice(0, 2);

  const cols: Col<HistoryEntry>[] = [
    { key: 'd', label: 'Fecha', value: (e) => e.createdAt, render: (e) => <span className="mono small">{fmtDateTime(e.createdAt)}<div className="tiny muted">{e.phase}</div></span> },
    { key: 'k', label: 'Tipo', value: (e) => e.kind, render: (e) => <span><span className={`badge ${e.status === 'recomendada' ? 'b-blue' : 'b-neutral'}`}>{e.status}</span><div className="tiny muted">{e.kind === 'combinada' ? `${e.comboType} · ${e.comboMode}` : 'simple'}</div></span> },
    { key: 'sel', label: 'Selección', render: (e) => e.kind === 'simple' && e.legs[0] ? <span><CompBadge c={e.legs[0].competition} /> {e.legs[0].fixtureLabel}<div className="small">{e.legs[0].selectionLabel} <span className="muted">· {e.legs[0].marketLabel}</span></div>{e.discardReason && <div className="tiny muted">Descartada: {e.discardReason}</div>}</span> : <span className="small">{e.legs.length ? e.legs.map((l) => `${l.selectionLabel} (${l.fixtureLabel})`).join(' + ') : 'Combinada ficticia'}</span> },
    { key: 'o', label: 'Cuota', num: true, value: (e) => e.totalOdds, render: (e) => fmtOdds(e.totalOdds) },
    { key: 'c', label: 'Cierre', num: true, value: (e) => e.closingOdds, render: (e) => fmtOdds(e.closingOdds) },
    { key: 'p', label: 'P. est.', num: true, value: (e) => e.jointProb, render: (e) => fmtPct(e.jointProb) },
    { key: 'r', label: 'Resultado', value: (e) => e.result, render: (e) => (e.result === 'pendiente' ? (READ_ONLY && !e.demo ? <span className="muted small">pendiente</span> : <SettleControl e={e} />) : <span>🔒 <b className={e.result === 'ganada' ? 'pos' : e.result === 'perdida' ? 'neg' : ''}>{e.result}</b><div className="tiny muted">{e.settledBy}</div></span>) },
    { key: 'pl', label: 'B/P (u)', num: true, value: (e) => profitOf(e), render: (e) => (e.result === 'pendiente' ? '—' : <span className={profitOf(e) >= 0 ? 'pos' : 'neg'}>{profitOf(e).toFixed(2)}</span>) },
  ];
  const exportFile = (fmt: 'json' | 'csv') => {
    const data = fmt === 'json' ? JSON.stringify(entries, null, 1) : ['fecha;fase;tipo;estado;partido;seleccion;cuota;cierre;prob;resultado;beneficio', ...entries.map((e) => [e.createdAt, e.phase, e.kind, e.status, e.legs.map((l) => l.fixtureLabel).join(' + '), e.legs.map((l) => l.selectionLabel).join(' + '), e.totalOdds, e.closingOdds ?? '', e.jointProb.toFixed(4), e.result, profitOf(e).toFixed(2)].join(';'))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: fmt === 'json' ? 'application/json' : 'text/csv' }));
    a.download = `seguimiento.${fmt}`;
    a.click();
  };
  const calData = cal.bins.filter((b) => b.n > 0).map((b) => ({ x: +(b.predicted * 100).toFixed(1), obs: +(b.observed * 100).toFixed(1), n: b.n, bin: b.bin }));

  return (
    <div className="stack">
      <div className="row spread">
        <div><h2 style={{ margin: 0 }}>Validación del modelo</h2><div className="muted small">Todas las value bets que detecta la app (no solo las de la cartera) y las combinadas guardadas a mano, para medir si el modelo acierta. Histórico inmutable (almacenado en el {historyBackend}). Stake plano de 1 unidad.</div></div>
        <div className="row">
          <Seg value={demo ? 'demo' : 'real'} onChange={(v) => setDemo(v === 'demo')} options={[{ v: 'real', l: 'Predicciones reales' }, { v: 'demo', l: 'Ficticias (demo)' }]} />
          {!READ_ONLY && <>
            <button className="btn sm" onClick={() => exportFile('csv')}>Exportar CSV</button>
            <button className="btn sm" onClick={() => exportFile('json')}>JSON</button>
          </>}
        </div>
      </div>
      {demo && (
        <div className="banner demo small">
          <div>Vista de entradas FICTICIAS. Puedes cargar un historial de demostración inventado para probar métricas y gráficos, y borrarlo después (las predicciones reales nunca se pueden borrar ni editar).
            <div className="row" style={{ marginTop: 6 }}><button className="btn sm" onClick={loadDemoHistory}>Cargar historial ficticio</button><button className="btn sm" onClick={() => (READ_ONLY || confirm('¿Borrar todas las entradas ficticias?')) && clearDemoHistory()}>Borrar entradas ficticias</button></div>
          </div>
        </div>
      )}
      <div className="row">
        <Seg value={kind} onChange={setKind} options={[{ v: 'todas', l: 'Simples y combinadas' }, { v: 'simple', l: 'Simples' }, { v: 'combinada', l: 'Combinadas' }]} />
        <Seg value={status} onChange={setStatus} options={[{ v: 'recomendada', l: 'Recomendadas' }, { v: 'descartada', l: 'Descartadas' }, { v: 'todas', l: 'Todas' }]} />
        <label className="small row gap-s">Banca inicial (u) <input type="number" value={bank} min={1} onChange={(e) => setBank(Math.max(1, Number(e.target.value)))} style={{ width: 80 }} /></label>
      </div>
      <div className="grid g4">
        <Kpi label="Predicciones" value={p.n} sub={`${p.settled} liquidadas · ${p.n - p.settled} pendientes`} />
        <Kpi label="Acierto" value={fmtPct(p.hitRate)} sub={`${p.won} ganadas · ${p.lost} perdidas · ${p.void} nulas`} />
        <Kpi label="Beneficio teórico" value={`${p.profit >= 0 ? '+' : ''}${p.profit.toFixed(2)} u`} tone={p.profit >= 0 ? 'pos' : 'neg'} sub={`Apostado ${p.staked} u`} />
        <Kpi label="Yield / ROI" value={fmtSignedPct(p.yield)} tone={p.yield >= 0 ? 'pos' : 'neg'} sub={`ROI s/ banca ${bank} u: ${fmtSignedPct(p.profit / bank)}`} />
      </div>
      <div className="grid g4">
        <Kpi label="CLV medio" value={fmtSignedPct(p.clv)} sub="Cuota tomada vs cuota de cierre (positivo = batir al mercado)" />
        <Kpi label="Brier score (simples)" value={cal.brier?.toFixed(3) ?? '—'} sub="0 = perfecto · 0.25 = moneda al aire" />
        <Kpi label="Log loss (simples)" value={cal.logLoss?.toFixed(3) ?? '—'} />
        <Kpi label="Descartadas: yield hipotético" value={fmtSignedPct(discarded.yield)} sub={`${discarded.settled} liquidadas · ¿descartamos bien?`} />
      </div>
      <div className="grid g2">
        <Card title="Beneficio acumulado (u)">
          <div style={{ height: 230 }}>
            {cum.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={cum}><CartesianGrid stroke="#233140" /><XAxis dataKey="i" stroke="#8b9bab" fontSize={11} /><YAxis stroke="#8b9bab" fontSize={11} width={36} /><Tooltip labelFormatter={(i) => `Apuesta ${i}`} /><ReferenceLine y={0} stroke="#56677a" /><Line type="monotone" dataKey="profit" name="Beneficio acumulado (u)" stroke="#2ee59d" dot={false} strokeWidth={2} /></LineChart>
              </ResponsiveContainer>
            ) : <div className="muted small">Sin apuestas liquidadas todavía.</div>}
          </div>
        </Card>
        <Card title={`Calibración (${cal.n} simples liquidadas)`}>
          <div style={{ height: 230 }}>
            {calData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={calData}><CartesianGrid stroke="#233140" /><XAxis dataKey="x" type="number" domain={[0, 100]} unit="%" stroke="#8b9bab" fontSize={11} name="Prob. estimada" /><YAxis domain={[0, 100]} unit="%" stroke="#8b9bab" fontSize={11} width={40} />
                  <Tooltip formatter={(v: number, n: string) => [`${v}%`, n]} labelFormatter={(x) => `Estimada ${x}%`} />
                  <Line dataKey="x" stroke="#56677a" strokeDasharray="4 4" dot={false} name="Calibración perfecta" />
                  <Scatter dataKey="obs" fill="#3fa7ff" name="Frecuencia observada" /><Legend />
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="muted small">Se necesitan predicciones simples liquidadas para evaluar la calibración.</div>}
          </div>
          <div className="tiny muted">Si los puntos quedan por debajo de la diagonal, el modelo sobreestima las probabilidades en ese tramo.</div>
        </Card>
      </div>
      {worst.length > 0 && <div className="banner info small">Tipos de análisis con peor calibración: {worst.map((w) => `${w.key} (acierto ${fmtPct(w.perf.hitRate)} vs ${fmtPct(w.perf.avgEstimated)} estimado, yield ${fmtSignedPct(w.perf.yield)})`).join(' · ')}.</div>}
      <div className="grid g2">
        <Card title="Rendimiento por competición"><SortTable rows={byComp} cols={perfCols('Competición')} initialSort="n" rowKey={(r) => r.key} /></Card>
        <Card title="Rendimiento por tipo de mercado"><SortTable rows={byMarket} cols={perfCols('Mercado')} initialSort="n" rowKey={(r) => r.key} /></Card>
      </div>
      <div className="grid g2">
        <Card title="Rendimiento por tipo de combinada"><SortTable rows={byCombo} cols={perfCols('Combinada')} initialSort="n" rowKey={(r) => r.key} /></Card>
        <Card title="Rendimiento por momento de análisis">
          <SortTable rows={byPhase} cols={perfCols('Fase')} initialSort="n" rowKey={(r) => r.key} />
          <div style={{ height: 140, marginTop: 10 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byComp.map((r) => ({ k: r.key, y: +(r.perf.yield * 100).toFixed(1) }))}><XAxis dataKey="k" stroke="#8b9bab" fontSize={11} /><YAxis unit="%" stroke="#8b9bab" fontSize={11} width={40} /><Tooltip /><ReferenceLine y={0} stroke="#56677a" /><Bar dataKey="y" name="Yield por competición" fill="#3fa7ff" radius={[3, 3, 0, 0]} /></BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
      <Card title={`Registro (${entries.length})`}>
        <SortTable rows={entries} cols={cols} initialSort="d" rowKey={(e) => e.id} max={40} />
        <div className="tiny muted" style={{ marginTop: 8 }}>🔒 Las predicciones no pueden modificarse; solo se liquidan una vez (automáticamente en modo en vivo para mercados de goles y resultado, o manualmente). La cuota de cierre automática es la última observada antes del inicio.</div>
      </Card>
    </div>
  );
}

export function Tracking() {
  return (
    <div className="stack">
      <DailyLedger />
      <details className="card" style={{ padding: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Validación del modelo: todas las value bets registradas (estadísticas, calibración, CLV)</summary>
        <div style={{ marginTop: 12 }}><ModelStats /></div>
      </details>
    </div>
  );
}

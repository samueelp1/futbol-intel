import { useState } from 'react';
import { SelectionTable } from '../components/shared';
import { Card, CompBadge, Pending, ProbBar, Seg, fmtDateTime } from '../components/ui';
import type { MarketGroup } from '../lib/model';
import { useApp } from '../state/store';

const GROUPS: { v: MarketGroup | 'ALL'; l: string }[] = [
  { v: 'ALL', l: 'Todos' }, { v: 'resultado', l: 'Resultado' }, { v: 'goles', l: 'Goles' }, { v: 'corneres', l: 'Córneres' }, { v: 'tiros', l: 'Tiros' }, { v: 'tarjetas', l: 'Tarjetas y faltas' }, { v: 'jugadores', l: 'Jugadores' },
];

export function Markets() {
  const { ds, analysis, fixtures, route } = useApp();
  const upcoming = fixtures.filter((f) => f.status !== 'finalizado');
  const [fxId, setFxId] = useState(route.query.get('fx') ?? upcoming[0]?.id ?? '');
  const [g, setG] = useState<MarketGroup | 'ALL'>('resultado');
  const [onlyOdds, setOnlyOdds] = useState(false);
  if (!ds || !analysis) return null;
  const fx = upcoming.find((f) => f.id === fxId) ?? upcoming[0];
  const m = fx ? analysis.models[fx.id] : undefined;
  const rows = fx ? (analysis.byFixture[fx.id] ?? []).filter((s) => (g === 'ALL' || s.group === g) && (!onlyOdds || s.odds)) : [];
  const missing = fx ? GROUPS.filter((x) => x.v !== 'ALL' && !(analysis.byFixture[fx.id] ?? []).some((s) => s.group === x.v)).map((x) => x.l) : [];
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Análisis de mercados</h1><div className="muted small">Probabilidad estimada, cuota, probabilidad implícita, valor esperado, justificación y riesgos. Pulsa una fila para ver el detalle.</div></div>
        <select value={fx?.id ?? ''} onChange={(e) => setFxId(e.target.value)} aria-label="Partido">{upcoming.map((f) => <option key={f.id} value={f.id}>{ds.teams[f.homeId]?.name} vs {ds.teams[f.awayId]?.name}</option>)}</select>
      </div>
      {fx && m && (
        <Card title={<span><CompBadge c={fx.competition} /> {ds.teams[fx.homeId]?.name} vs {ds.teams[fx.awayId]?.name}</span>} right={<span className="small muted">{fmtDateTime(fx.kickoff)}</span>}>
          <ProbBar h={m.probs.H} d={m.probs.D} a={m.probs.A} />
          <div className="small muted" style={{ marginTop: 6 }}>λ {m.lambdaH.toFixed(2)} – {m.lambdaA.toFixed(2)}{m.corners && ` · Córneres esperados ${(m.corners.muH + m.corners.muA).toFixed(1)}`}{m.cards && ` · Amarillas esperadas ${(m.cards.muH + m.cards.muA).toFixed(1)}`}</div>
        </Card>
      )}
      {!ds.coverage.odds && <Pending>Sin fuente de cuotas: se muestran probabilidades del modelo, pero no cuota, probabilidad implícita ni valor esperado.</Pending>}
      {missing.length > 0 && <Pending>Mercados sin datos suficientes para este partido: {missing.join(', ')}. No se estiman sin estadísticas de base.</Pending>}
      <Card title={`Selecciones (${rows.length})`} right={
        <div className="row">
          <Seg value={g} onChange={setG} options={GROUPS} />
          <label className="small row gap-s"><input type="checkbox" checked={onlyOdds} onChange={(e) => setOnlyOdds(e.target.checked)} /> Solo con cuota</label>
        </div>
      }>
        <SelectionTable rows={rows} max={60} initialSort={g === 'ALL' ? 'ev' : 'est'} />
        <div className="tiny muted" style={{ marginTop: 8 }}>
          <b>P. implícita</b> = 1/cuota. <b>P. mercado s/margen</b>: margen eliminado por el método de potencia en mercados completos. <b>P. estimada</b>: mezcla del modelo con el mercado (el modelo pesa 25-45 % con xG y 20-40 % sin xG, según la calidad de los datos) para no sobreestimar ventajas.
          <b> VE</b> = p × cuota − 1. Una selección probable no es necesariamente rentable.
        </div>
      </Card>
    </div>
  );
}

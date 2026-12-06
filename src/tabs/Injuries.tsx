import { useState } from 'react';
import { LineupPanel, LineupStatusLine } from '../components/LineupPanel';
import { Pitch } from '../components/Pitch';
import { AvailBadge, Card, CompBadge, Crest, Pending, SourceLine, fmtDateTime } from '../components/ui';
import { useApp } from '../state/store';
import type { AvailabilityStatus, Fixture } from '../types';

const TYPE_L = { lesion: 'Lesión', sancion: 'Sanción', duda: 'Duda', recuperado: 'Recuperado', rotacion: 'Posible rotación' };
const STATUS_OPTS: { v: AvailabilityStatus | 'ALL'; l: string }[] = [
  { v: 'ALL', l: 'Todos los estados' }, { v: 'confirmado', l: 'Confirmado' }, { v: 'muy_probable', l: 'Muy probable' },
  { v: 'duda', l: 'Duda' }, { v: 'no_disponible', l: 'No disponible' }, { v: 'no_verificado', l: 'Información no verificada' },
];

export function Injuries() {
  const { ds, fixtures, route } = useApp();
  const [fxId, setFxId] = useState(route.query.get('fx') ?? 'ALL');
  const [st, setSt] = useState<AvailabilityStatus | 'ALL'>('ALL');
  if (!ds) return null;
  const upcoming = fixtures.filter((f) => f.status !== 'finalizado');
  const list: Fixture[] = fxId === 'ALL' ? upcoming : upcoming.filter((f) => f.id === fxId);
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Lesiones y alineaciones</h1><div className="muted small">Estado de disponibilidad, impacto en el equipo y mercados afectados.</div></div>
        <div className="row">
          <select value={fxId} onChange={(e) => setFxId(e.target.value)} aria-label="Partido"><option value="ALL">Todos los partidos próximos</option>{upcoming.map((f) => <option key={f.id} value={f.id}>{ds.teams[f.homeId]?.name} vs {ds.teams[f.awayId]?.name}</option>)}</select>
          <select value={st} onChange={(e) => setSt(e.target.value as AvailabilityStatus | 'ALL')} aria-label="Estado">{STATUS_OPTS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>
        </div>
      </div>
      {!ds.coverage.injuries && <Pending>No hay fuente de lesiones conectada (API_FOOTBALL_KEY). Sin ella, el control de calidad marca «lesiones no comprobadas» y la confianza baja.</Pending>}
      {!ds.coverage.lineups && <Pending>Las alineaciones confirmadas se consultan con API-Football ~1 h antes del inicio.</Pending>}
      <div className="banner info small">Leyenda de estados: <b>Confirmado</b> (situación oficial) · <b>Muy probable</b> · <b>Duda</b> · <b>No disponible</b> · <b>Información no verificada</b> (rumor o fuente única no oficial). Los ajustes del modelo ponderan cada estado: 100 % / 85 % / 50 % / 100 % / 25 %.</div>
      {list.map((fx) => (
        <Card key={fx.id} title={<span><CompBadge c={fx.competition} /> {ds.teams[fx.homeId]?.name} vs {ds.teams[fx.awayId]?.name}</span>} right={<span className="small muted">{fmtDateTime(fx.kickoff)} · <LineupStatusLine fx={fx} /></span>}>
          <div style={{ marginBottom: 12 }}><Pitch fx={fx} ds={ds} /></div>
          <div className="grid g2">
            {[fx.homeId, fx.awayId].map((tid, side) => {
              const av = ds.availability.filter((a) => a.teamId === tid && (st === 'ALL' || a.status === st));
              return (
                <div key={tid} className="stack" style={{ gap: 8 }}>
                  <b><Crest team={ds.teams[tid]} /> {ds.teams[tid]?.name}</b>
                  {av.length ? av.map((a) => (
                    <div key={a.id} style={{ borderLeft: `3px solid ${a.type === 'recuperado' ? 'var(--good)' : a.status === 'duda' ? 'var(--mid)' : 'var(--bad)'}`, paddingLeft: 10 }}>
                      <div className="row spread"><b>{a.playerName}</b><span className="row gap-s"><span className="badge b-neutral">{TYPE_L[a.type]}</span><AvailBadge s={a.status} /></span></div>
                      <div className="small">{a.detail}{a.expectedReturn && <span className="muted"> · Regreso estimado: {a.expectedReturn}</span>}</div>
                      <div className="small" style={{ marginTop: 2 }}><b>Impacto:</b> {a.impactText}</div>
                      <div className="small muted">Mercados afectados: {a.marketsAffected.join(', ')}</div>
                      <SourceLine s={a.source} />
                    </div>
                  )) : <div className="small muted">{ds.coverage.injuries ? 'Sin bajas ni dudas registradas.' : 'Sin datos.'}</div>}
                  <LineupPanel fx={fx} side={side === 0 ? 'home' : 'away'} />
                </div>
              );
            })}
          </div>
        </Card>
      ))}
      {!list.length && <Card><div className="muted">No hay partidos próximos.</div></Card>}
    </div>
  );
}

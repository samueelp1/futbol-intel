import { useState } from 'react';
import { Card, CompareRow, Crest, Pending, SourceLine } from '../components/ui';
import { tacticalReport } from '../lib/tactics';
import { useApp } from '../state/store';
import type { TacticalProfile, Team } from '../types';

function Profile({ t, p }: { t: Team; p: TacticalProfile }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <b><Crest team={t} /> {t.name}</b>
      <div className="small">Entrenador: <b>{p.coach}</b> · Sistema <span className="mono">{p.formation}</span> · Bloque <b>{p.blockHeight}</b> · Salida <b>{p.buildUp}</b></div>
      <div className="small"><b>Fortalezas:</b> {p.strengths.join('; ')}</div>
      <div className="small"><b>Vulnerabilidades:</b> {p.vulnerabilities.join('; ')}</div>
      <SourceLine s={p.source} />
    </div>
  );
}

export function Tactics() {
  const { ds, analysis, fixtures, route, nav } = useApp();
  const upcoming = fixtures.filter((f) => f.status !== 'finalizado');
  const [fxId, setFxId] = useState(route.query.get('fx') ?? upcoming[0]?.id ?? '');
  if (!ds || !analysis) return null;
  const fx = upcoming.find((f) => f.id === fxId) ?? upcoming[0];
  const m = fx ? analysis.models[fx.id] : undefined;
  const ht = fx ? ds.teams[fx.homeId] : undefined, at = fx ? ds.teams[fx.awayId] : undefined;
  const rep = m ? tacticalReport(m, ds) : undefined;
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Análisis táctico</h1><div className="muted small">Sistemas, presión, bloque, transiciones, bandas, balón parado y su efecto en los mercados.</div></div>
        <select value={fx?.id ?? ''} onChange={(e) => setFxId(e.target.value)} aria-label="Partido">{upcoming.map((f) => <option key={f.id} value={f.id}>{ds.teams[f.homeId]?.name} vs {ds.teams[f.awayId]?.name}</option>)}</select>
      </div>
      {!fx || !m || !ht || !at || !rep ? <Card><div className="muted">Selecciona un partido próximo.</div></Card> : !rep.available ? (
        <Pending>{rep.summary}</Pending>
      ) : (
        <>
          <Card title="Resumen del planteamiento"><p style={{ margin: 0 }}>{rep.summary}</p></Card>
          <div className="grid g2">
            <Card title="Perfiles de juego">
              <div className="row spread small" style={{ marginBottom: 6 }}><b style={{ color: 'var(--accent)' }}>{ht.short}</b><b style={{ color: 'var(--accent2)' }}>{at.short}</b></div>
              <CompareRow label="Presión" h={ht.tactics!.pressing} a={at.tactics!.pressing} fmt={(x) => x.toFixed(0)} />
              <CompareRow label="Transiciones" h={ht.tactics!.transitions} a={at.tactics!.transitions} fmt={(x) => x.toFixed(0)} />
              <CompareRow label="Juego por bandas" h={ht.tactics!.widePlay} a={at.tactics!.widePlay} fmt={(x) => x.toFixed(0)} />
              <CompareRow label="Amenaza balón parado" h={ht.tactics!.setPieceThreat} a={at.tactics!.setPieceThreat} fmt={(x) => x.toFixed(0)} />
              <CompareRow label="Vulnerab. balón parado" h={ht.tactics!.setPieceVulnerability} a={at.tactics!.setPieceVulnerability} fmt={(x) => x.toFixed(0)} higherIsBetter={false} />
              <CompareRow label="Posesión %" h={ht.tactics!.possession} a={at.tactics!.possession} fmt={(x) => x.toFixed(0)} />
              <div className="tiny muted" style={{ marginTop: 6 }}>Índices 0-100 (presión ≈ inverso del PPDA normalizado).</div>
            </Card>
            <Card title="Emparejamientos clave">
              <ul className="clean small">{rep.matchups.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </Card>
          </div>
          <div className="grid g2">
            <Card><Profile t={ht} p={ht.tactics!} /></Card>
            <Card><Profile t={at} p={at.tactics!} /></Card>
          </div>
          <Card title={`Cruces tácticos e impacto en mercados (${rep.clashes.length})`} right={<button className="btn sm" onClick={() => nav(`mercados?fx=${fx.id}`)}>Ver mercados →</button>}>
            {rep.clashes.length ? (
              <div className="stack" style={{ gap: 10 }}>
                {rep.clashes.map((c, i) => (
                  <div key={i} style={{ borderLeft: '3px solid var(--accent2)', paddingLeft: 10 }}>
                    <b>{c.title}</b>
                    <div className="small">{c.text}</div>
                    <div className="row gap-s" style={{ marginTop: 4 }}>{c.markets.map((mk) => <span key={mk} className="badge b-blue">{mk}</span>)}</div>
                  </div>
                ))}
              </div>
            ) : <div className="muted small">No se detectan incompatibilidades de estilo que alteren claramente la estimación estadística.</div>}
            <div className="tiny muted" style={{ marginTop: 8 }}>El análisis táctico matiza la justificación y los argumentos a favor/en contra; no modifica directamente las probabilidades numéricas para evitar contar dos veces la misma información.</div>
          </Card>
        </>
      )}
    </div>
  );
}

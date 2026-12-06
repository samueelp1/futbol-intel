// Interfaz de la actualización: avisos con el informe de cada actualización y lista de cambios detectados.
import { useEffect, useState } from 'react';
import { useApp } from '../state/store';
import type { ChangeEvent, RefreshReport } from '../types';
import { fmtDateTime } from './ui';

const TRIGGER: Record<RefreshReport['trigger'], string> = {
  inicio: 'Carga inicial', manual: 'Manual', automatica: 'Automática', previa: 'Revisión previa', alineaciones: 'Alineaciones',
};
const SRC_SHORT: Record<string, string> = { 'football-data.org': 'football-data', 'API-Football': 'API-Football', 'The Odds API': 'cuotas' };
const ICON: Record<ChangeEvent['type'], string> = { cuota: '💱', lesion: '✚', alineacion: '🧾', horario: '🕒', valor: '★', resultado: '🏁' };

export function triggerLabel(t: RefreshReport['trigger']) {
  return TRIGGER[t];
}

/** Resumen de una actualización en una línea: duración, peticiones reales por fuente y resultados. */
export function ReportLine({ r }: { r: RefreshReport }) {
  const reqs = Object.entries(r.requests).map(([k, v]) => `${SRC_SHORT[k] ?? k} ${v}`).join(' · ') || 'todo desde caché';
  return (
    <span className="small">
      {TRIGGER[r.trigger]} · {(r.durationMs / 1000).toFixed(1)} s · peticiones: {reqs}
      {r.errors > 0 && <span style={{ color: 'var(--warn)' }}> · {r.errors} error(es)</span>}
      {' '}· {r.changes.length} cambio(s){r.recorded ? ` · ${r.recorded} predicción(es) registradas` : ''}{r.settled ? ` · ${r.settled} liquidadas` : ''}
    </span>
  );
}

export function Toasts() {
  const { toasts, dismissToast, nav } = useApp();
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <div className="row spread" style={{ alignItems: 'flex-start' }}>
            <b>{t.kind === 'error' ? '⛔ ' : t.kind === 'auto' ? '🔄 ' : '✅ '}{t.title}</b>
            <button className="btn ghost sm" onClick={() => dismissToast(t.id)} aria-label="Cerrar">✕</button>
          </div>
          {t.message && <div className="small">{t.message}</div>}
          {t.report && (
            <>
              <ReportLine r={t.report} />
              {t.report.changes.slice(0, 4).map((c) => <div key={c.id} className="small" style={{ marginTop: 3 }}>{ICON[c.type]} {c.fixtureLabel ? <b>{c.fixtureLabel}: </b> : null}{c.text.slice(0, 140)}</div>)}
              {t.report.changes.length > 4 && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => { nav('dashboard'); dismissToast(t.id); }}>Ver los {t.report.changes.length} cambios</button>}
              {t.report.notes.map((n, i) => <div key={i} className="tiny muted" style={{ marginTop: 3 }}>{n}</div>)}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export function ChangeList({ items, empty, max = 30 }: { items: ChangeEvent[]; empty: string; max?: number }) {
  const { nav } = useApp();
  const [n, setN] = useState(max);
  if (!items.length) return <div className="muted small">{empty}</div>;
  return (
    <div className="stack" style={{ gap: 0 }}>
      {items.slice(0, n).map((c) => (
        <div key={c.id} className="change-row">
          <span className="change-ico" title={c.type}>{ICON[c.type]}</span>
          <div style={{ minWidth: 0 }}>
            <div className="small">
              {c.severity === 'importante' && <span className="badge b-baja" style={{ marginRight: 6 }}>Importante</span>}
              {c.fixtureLabel && c.fixtureId ? <a href={`#/partidos/${c.fixtureId}`} onClick={(e) => { e.preventDefault(); nav(`partidos/${c.fixtureId}`); }}><b>{c.fixtureLabel}</b></a> : c.fixtureLabel ? <b>{c.fixtureLabel}</b> : null}
              {c.fixtureLabel ? ': ' : ''}{c.text}
            </div>
            <div className="tiny muted">{fmtDateTime(c.at)}</div>
          </div>
        </div>
      ))}
      {items.length > n && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setN(n + max)}>Ver más ({items.length - n})</button>}
    </div>
  );
}

/** «hace X min», refrescado cada 30 s. */
export function Ago({ iso }: { iso?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30e3);
    return () => clearInterval(t);
  }, []);
  if (!iso) return <>—</>;
  const min = (Date.now() - new Date(iso).getTime()) / 60e3;
  return <span title={fmtDateTime(iso)}>{min < 1 ? 'ahora mismo' : min < 60 ? `hace ${Math.round(min)} min` : min < 1440 ? `hace ${(min / 60).toFixed(1)} h` : `hace ${Math.round(min / 1440)} d`}</span>;
}

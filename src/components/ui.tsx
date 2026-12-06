// Componentes reutilizables de la interfaz.
import { useMemo, useState, type ReactNode } from 'react';
import type { Confidence } from '../lib/evaluate';
import { COMPETITIONS, type AvailabilityStatus, type CompetitionId, type SourceRef, type Team, type Verification } from '../types';
import type { FormSummary } from '../lib/model';
import { READ_ONLY } from '../env';

export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && <div className="card-h"><h2>{title}</h2>{right}</div>}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'pos' | 'neg' }) {
  return (
    <div className="kpi">
      <div className="l">{label}</div>
      <div className={`v ${tone ?? ''}`}>{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}

const CONF_CLASS: Record<Confidence, string> = { Alta: 'b-alta', Media: 'b-media', Baja: 'b-baja', 'Sin recomendación': 'b-sin' };
export function ConfBadge({ c, score }: { c: Confidence; score?: number }) {
  const dots = { Alta: '●●●', Media: '●●○', Baja: '●○○', 'Sin recomendación': '○○○' }[c];
  return <span className={`badge ${CONF_CLASS[c]}`} title={score !== undefined ? `Puntuación de confianza ${score}/100 (no es probabilidad de acierto)` : undefined}>{dots} {c}</span>;
}

const VERIF: Record<Verification, [string, string]> = {
  verificado: ['b-alta', 'Verificado'], contrastado: ['b-blue', 'Contrastado'], no_verificado: ['b-baja', 'No verificado'],
  ficticio: ['b-demo', 'Ficticio'], no_disponible: ['b-sin', 'No disponible'],
};
export function VerifBadge({ v }: { v: Verification }) {
  const [c, l] = VERIF[v];
  return <span className={`badge ${c}`}>{l}</span>;
}

const AV: Record<AvailabilityStatus, [string, string]> = {
  confirmado: ['b-sin', 'Confirmado'], muy_probable: ['b-baja', 'Muy probable'], duda: ['b-media', 'Duda'],
  no_disponible: ['b-sin', 'No disponible'], no_verificado: ['b-neutral', 'Información no verificada'],
};
export function AvailBadge({ s }: { s: AvailabilityStatus }) {
  const [c, l] = AV[s];
  return <span className={`badge ${c}`}>{l}</span>;
}

export function CompBadge({ c }: { c: CompetitionId }) {
  const info = COMPETITIONS[c];
  return <span className="badge b-neutral" title={info.name}><span className="comp-dot" style={{ background: info.color }} />{info.short}</span>;
}

export function SourceLine({ s }: { s: SourceRef }) {
  return (
    <span className="tiny muted">
      Fuente: {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}
      {s.publishedAt && <> · publicado {fmtDateTime(s.publishedAt)}</>} · consultado {fmtDateTime(s.fetchedAt)} · <VerifBadge v={s.verification} />
      {s.note && <> · {s.note}</>}
    </span>
  );
}

export function Pending({ children }: { children: ReactNode }) {
  return <div className="pending">⏳ <b>Pendiente de conexión.</b> {children}</div>;
}

export function Crest({ team, size = 22 }: { team?: Team; size?: number }) {
  if (team?.crest && !READ_ONLY) return <img className="crest" src={team.crest} alt="" style={{ width: size, height: size }} />;
  // Iniciales de las dos primeras palabras significativas (Real Sociedad → RS, Real Madrid → RM)
  const words = (team?.name ?? '').split(/\s+/).filter((w) => w.length > 2 && !/^(FC|CF|AFC|SSC|RCD|Club|de|del)$/i.test(w));
  const ini = (words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? team?.short ?? '?').slice(0, 2)).toUpperCase();
  return <span className="crest" style={{ width: size, height: size }}>{ini}</span>;
}

export function ProbBar({ h, d, a }: { h: number; d: number; a: number }) {
  return (
    <div>
      <div className="probbar">
        <div style={{ width: `${h * 100}%`, background: 'var(--accent)' }} />
        <div style={{ width: `${d * 100}%`, background: '#56677a' }} />
        <div style={{ width: `${a * 100}%`, background: 'var(--accent2)' }} />
      </div>
      <div className="row spread tiny muted mono" style={{ marginTop: 3 }}>
        <span>1 · {(h * 100).toFixed(0)}%</span><span>X · {(d * 100).toFixed(0)}%</span><span>2 · {(a * 100).toFixed(0)}%</span>
      </div>
    </div>
  );
}

export function FormChips({ f }: { f: FormSummary }) {
  if (!f.n) return <span className="muted small">Sin partidos</span>;
  return <span className="row gap-s" style={{ gap: 3 }}>{f.seq.map((r, i) => <span key={i} className={`form-chip f${r}`}>{r === 'W' ? 'V' : r === 'D' ? 'E' : 'D'}</span>)}</span>;
}

export function CompareRow({ label, h, a, fmt = (x: number) => x.toFixed(2), higherIsBetter = true }: { label: string; h?: number; a?: number; fmt?: (x: number) => string; higherIsBetter?: boolean }) {
  if (h === undefined || a === undefined)
    return (
      <div className="cmp"><span className="mono muted">—</span><div /><span className="lab">{label}</span><div /><span className="mono muted" style={{ textAlign: 'right' }}>—</span></div>
    );
  const max = Math.max(Math.abs(h), Math.abs(a), 1e-9);
  const hb = higherIsBetter ? h >= a : h <= a;
  return (
    <div className="cmp">
      <span className="mono" style={{ color: hb ? 'var(--accent)' : undefined }}>{fmt(h)}</span>
      <div className="bar l"><div style={{ width: `${(Math.abs(h) / max) * 100}%`, background: 'var(--accent)' }} /></div>
      <span className="lab">{label}</span>
      <div className="bar"><div style={{ width: `${(Math.abs(a) / max) * 100}%`, background: 'var(--accent2)' }} /></div>
      <span className="mono" style={{ textAlign: 'right', color: !hb ? 'var(--accent2)' : undefined }}>{fmt(a)}</span>
    </div>
  );
}

export interface Col<T> {
  key: string;
  label: ReactNode;
  value?: (r: T) => number | string | undefined;
  render?: (r: T) => ReactNode;
  num?: boolean;
  title?: string;
}

export function SortTable<T>({ rows, cols, initialSort, initialDir = 'desc', onRow, rowKey, max }: { rows: T[]; cols: Col<T>[]; initialSort?: string; initialDir?: 'asc' | 'desc'; onRow?: (r: T) => void; rowKey: (r: T) => string; max?: number }) {
  const [sort, setSort] = useState(initialSort);
  const [dir, setDir] = useState<'asc' | 'desc'>(initialDir);
  const [limit, setLimit] = useState(max ?? 1e9);
  const sorted = useMemo(() => {
    const c = cols.find((x) => x.key === sort);
    if (!c?.value) return rows;
    return [...rows].sort((a, b) => {
      const va = c.value!(a), vb = c.value!(b);
      if (va === undefined && vb === undefined) return 0;
      if (va === undefined) return 1;
      if (vb === undefined) return -1;
      const r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return dir === 'asc' ? r : -r;
    });
  }, [rows, cols, sort, dir]);
  return (
    <>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} title={c.title} className={`${c.num ? 'num' : ''} ${c.value ? 'sortable' : ''}`}
                  onClick={() => { if (!c.value) return; if (sort === c.key) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(c.key); setDir('desc'); } }}>
                  {c.label}{sort === c.key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((r) => (
              <tr key={rowKey(r)} className={onRow ? 'clickable' : ''} onClick={onRow ? () => onRow(r) : undefined}>
                {cols.map((c) => <td key={c.key} className={c.num ? 'num mono' : ''}>{c.render ? c.render(r) : String(c.value?.(r) ?? '—')}</td>)}
              </tr>
            ))}
            {!sorted.length && <tr><td colSpan={cols.length} className="muted">Sin resultados con los filtros actuales.</td></tr>}
          </tbody>
        </table>
      </div>
      {sorted.length > limit && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setLimit(limit + (max ?? 50))}>Mostrar más ({sorted.length - limit} restantes)</button>}
    </>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: ReactNode }[]; onChange: (v: T) => void }) {
  return <div className="seg">{options.map((o) => <button key={o.v} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>)}</div>;
}

export function Meter({ v, color }: { v: number; color?: string }) {
  return <div className="meter"><div style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} /></div>;
}

export const fmtDateTime = (iso?: string) => (iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: 'short' });
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
export const isSameDay = (iso: string, d = new Date()) => new Date(iso).toDateString() === d.toDateString();

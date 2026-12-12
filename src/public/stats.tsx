// Piezas comunes de los dos seguimientos (el personal y el del administrador).
import type { Result } from './data';
import { dayTitle, eur, pct } from './format';

export const SLOTS: [string, string][] = [
  ['simple', 'Simple del día'], ['conservadora', 'Combinada cuota ≈2'], ['equilibrada', 'Combinada cuota ≈5'],
  ['intermedia', 'Combinada cuota ≈10'], ['arriesgada', 'Combinada cuota ≈20'], ['muy_arriesgada', 'Combinada cuota ≈40'],
];
export const slotIdx = (s: string) => { const i = SLOTS.findIndex(([k]) => k === s); return i < 0 ? 99 : i; };
export const sign = (x: number) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');

export interface Row { day: string; result: Result; stake: number; profit: number }
/** Resumen: las nulas devuelven el dinero y no cuentan como apostado ni como acierto. */
export function summary(rows: Row[]) {
  const closed = rows.filter((r) => r.result === 'ganada' || r.result === 'perdida');
  const staked = closed.reduce((s, r) => s + r.stake, 0);
  const profit = closed.reduce((s, r) => s + r.profit, 0);
  const won = closed.filter((r) => r.result === 'ganada').length;
  return { n: rows.length, closed: closed.length, won, staked, profit, roi: staked ? profit / staked : 0, pending: rows.filter((r) => r.result === 'pendiente') };
}
export const roiText = (s: { staked: number; roi: number }) => (s.staked ? `${s.roi > 0 ? '+' : ''}${Math.round(s.roi * 100)} %` : '—');

/** Tabla de aciertos y balance por grupos (tipo de apuesta, competición…). */
export function GroupTable({ head, groups }: { head: string; groups: { key: string; title: string; rows: Row[]; off?: boolean }[] }) {
  return (
    <div className="card table-card">
      <table className="rtable">
        <thead><tr><th>{head}</th><th>Acertadas</th><th>Balance</th></tr></thead>
        <tbody>
          {groups.map((g) => {
            const t = summary(g.rows);
            return (
              <tr key={g.key} className={g.off ? 'off-bal' : ''}>
                <td>{g.title}</td>
                <td>{t.won} de {t.closed}{t.closed ? <span className="muted small"> · {pct(t.won / t.closed)}</span> : null}</td>
                <td className={sign(t.profit)} title={`${eur(t.staked)} apostados`}>{eur(t.profit, true)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function BalanceChart({ bets }: { bets: Row[] }) {
  const days = [...new Set(bets.filter((b) => b.result !== 'pendiente').map((b) => b.day))].sort();
  if (days.length < 1) return null;
  let acc = 0;
  // Empieza en 0 € (antes del primer día) para que se vea de dónde parte el balance
  const pts = [{ d: '', v: 0 }, ...days.map((d) => { acc += bets.filter((b) => b.day === d).reduce((s, b) => s + b.profit, 0); return { d, v: acc }; })];
  const W = 640, H = 160, P = 24;
  const min = Math.min(0, ...pts.map((p) => p.v)), max = Math.max(0, ...pts.map((p) => p.v));
  const x = (i: number) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (v: number) => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1].v;
  return (
    <div className="card chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Balance acumulado: ${eur(last, true)}`}>
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} className="ch-zero" />
        <path d={`${path} L${x(pts.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} className={last >= 0 ? 'ch-area pos' : 'ch-area neg'} />
        <path d={path} className={last >= 0 ? 'ch-line pos' : 'ch-line neg'} />
        {pts.map((p, i) => <circle key={p.d} cx={x(i)} cy={y(p.v)} r={3.5} className={p.v >= 0 ? 'ch-dot pos' : 'ch-dot neg'}><title>{p.d ? `${dayTitle(p.d, p.d).replace('Hoy, ', '')}: ${eur(p.v, true)}` : 'Inicio: 0 €'}</title></circle>)}
        <text x={P} y={14} className="ch-lbl">{eur(max, true)}</text>
        <text x={P} y={H - 6} className="ch-lbl">{eur(min, true)}</text>
      </svg>
    </div>
  );
}

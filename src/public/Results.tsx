// Resultados: el seguimiento honesto de todas las apuestas publicadas (dinero ficticio).
import type { PubBet, PublicData } from './data';
import { dayTitle, eur, odds, pct, time } from './format';
import { Empty, ResultMark, Section, TIER } from './ui';

function stats(bets: PubBet[]) {
  const settled = bets.filter((b) => b.result !== 'pendiente');
  const counted = settled.filter((b) => b.result !== 'nula');
  const staked = counted.reduce((s, b) => s + b.stake, 0);
  const profit = settled.reduce((s, b) => s + b.profit, 0);
  const won = settled.filter((b) => b.result === 'ganada').length;
  return { n: bets.length, settled: settled.length, counted: counted.length, won, staked, profit, roi: staked ? profit / staked : 0 };
}

function BalanceChart({ bets }: { bets: PubBet[] }) {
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

export function Results({ data }: { data: PublicData }) {
  const bets = data.bets;
  if (!bets.length) return <Empty icon="📊">Todavía no hay apuestas publicadas. Vuelve mañana.</Empty>;
  const s = stats(bets);
  const days = [...new Set(bets.map((b) => b.day))].sort().reverse();
  const first = days[days.length - 1];
  const types = [...new Map(bets.map((b) => [b.slot, b.title])).entries()];
  const order = ['simple', 'conservadora', 'equilibrada', 'intermedia', 'arriesgada', 'muy_arriesgada'];
  types.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));

  return (
    <>
      <div className="page-head">
        <h1>Resultados</h1>
        <p className="sec-sub">Todas las apuestas que hemos publicado, acertadas y falladas, sin borrar ninguna. Las seguimos con <b>dinero ficticio</b>: {data.stakes.simple} € en la simple del día y {data.stakes.combo} € en cada combinada.</p>
      </div>
      {days.length < 30 && <p className="note">Llevamos {days.length} {days.length === 1 ? 'día' : 'días'} de seguimiento (desde el {new Date(`${first}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}). Es poco tiempo: unos pocos días buenos o malos no demuestran nada.</p>}

      <div className="kpis">
        <div className="kpi"><span>Balance</span><b className={s.profit > 0 ? 'pos' : s.profit < 0 ? 'neg' : ''}>{eur(s.profit, true)}</b><small>de {eur(s.staked)} apostados</small></div>
        <div className="kpi"><span>Acertadas</span><b>{s.won} de {s.counted}</b><small>{s.counted ? pct(s.won / s.counted) : '—'} de las apuestas cerradas</small></div>
        <div className="kpi"><span>Rentabilidad</span><b className={s.roi > 0 ? 'pos' : s.roi < 0 ? 'neg' : ''}>{s.staked ? `${s.roi > 0 ? '+' : ''}${Math.round(s.roi * 100)} %` : '—'}</b><small>ganado o perdido por cada 100 € apostados</small></div>
        <div className="kpi"><span>Pendientes</span><b>{s.n - s.settled}</b><small>se cierran solas al acabar los partidos</small></div>
      </div>

      <BalanceChart bets={bets} />

      <Section title="Por tipo de apuesta">
        <div className="card table-card">
          <table className="rtable">
            <thead><tr><th>Apuesta</th><th>Acertadas</th><th>Balance</th></tr></thead>
            <tbody>
              {types.map(([slot, title]) => {
                const t = stats(bets.filter((b) => b.slot === slot));
                return <tr key={slot}><td>{title}</td><td>{t.won} de {t.counted}</td><td className={t.profit > 0 ? 'pos' : t.profit < 0 ? 'neg' : ''}>{eur(t.profit, true)}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Día a día">
        <div className="days">
          {days.map((d) => {
            const dayBets = bets.filter((b) => b.day === d);
            const ds = stats(dayBets);
            return (
              <div key={d} className="day card">
                <div className="day-head">
                  <b>{dayTitle(d, data.today)}</b>
                  <span>{ds.settled ? <>{ds.won}/{ds.counted} · <span className={ds.profit > 0 ? 'pos' : ds.profit < 0 ? 'neg' : ''}>{eur(ds.profit, true)}</span></> : 'En juego'}</span>
                </div>
                {dayBets.map((b) => (
                  <details key={b.slot} className="dbet">
                    <summary>
                      <ResultMark r={b.result} />
                      <span className="dbet-title">{b.title}{b.tier !== 'normal' && <span className="muted small"> · {TIER[b.tier].text.toLowerCase()}</span>}</span>
                      <span className="dbet-odds">{odds(b.odds)}</span>
                      <span className={`dbet-profit ${b.profit > 0 ? 'pos' : b.profit < 0 ? 'neg' : 'muted'}`}>{b.result === 'pendiente' ? `${b.stake} €` : eur(b.profit, true)}</span>
                    </summary>
                    <ul className="dlegs">
                      {b.legs.map((l, i) => (
                        <li key={i}>
                          <ResultMark r={l.result ?? (b.legs.length === 1 ? b.result : undefined)} />
                          <span><b>{l.pick}</b> <span className="muted">({odds(l.odds)})</span><br /><span className="muted small">{l.match} · {time(l.kickoff)}{l.score ? ` · terminó ${l.score}` : ''}</span></span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}

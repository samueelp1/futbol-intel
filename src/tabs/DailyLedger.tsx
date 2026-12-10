// Cartera diaria ficticia: 1 simple + 1 combinada por cuota objetivo cada día, 10 € por apuesta.
// Muestra día a día qué se jugó, qué pata falló y la cuenta (por día, por tipo y acumulada).
import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CompBadge, Kpi, fmtDateTime } from '../components/ui';
import { DAILY_LOCK_HOUR, DAILY_SLOTS, DAILY_STAKE_COMBO, DAILY_STAKE_SIMPLE, SIMPLE_ODDS, slotLabel, inTracking, TRACKING_START, countsInBalance } from '../lib/daily';
import { COMBO_DEFS } from '../lib/combos';
import { fmtOdds, fmtPct } from '../lib/odds';
import { profitOf } from '../lib/tracking';
import { useApp } from '../state/store';
import type { BetResult, Fixture, HistoryEntry, HistoryLeg } from '../types';

const eur = (x: number, sign = true) => `${sign && x > 0 ? '+' : ''}${x.toFixed(2).replace('.', ',')} €`;
const dayTitle = (d: string) => {
  const dt = new Date(`${d}T12:00:00`);
  return `${dt.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })} (${dt.toLocaleDateString('es-ES', { weekday: 'long' })})`;
};
const tone = (x: number) => (x > 0 ? 'pos' : x < 0 ? 'neg' : undefined);
const slotOrder = (k: string) => DAILY_SLOTS.findIndex((s) => s.key === k);
const returned = (e: HistoryEntry) => (e.result === 'ganada' ? e.stake * (e.settledOdds ?? e.totalOdds) : e.result === 'nula' ? e.stake : 0);

function Mark({ r, size = 15 }: { r?: BetResult; size?: number }) {
  const m = r === 'ganada' ? ['✓', 'var(--good)', 'Acertada'] : r === 'perdida' ? ['✗', 'var(--bad)', 'Fallada'] : r === 'nula' ? ['–', 'var(--muted)', 'Nula (se devuelve)'] : ['⏳', 'var(--muted)', 'Pendiente'];
  return <span title={m[2]} style={{ color: m[1], fontWeight: 800, fontSize: size, width: 18, display: 'inline-block', textAlign: 'center' }}>{m[0]}</span>;
}

/** Totales de un grupo de apuestas de la cartera. */
function tally(es: HistoryEntry[]) {
  const settled = es.filter((e) => e.result !== 'pendiente');
  const staked = settled.reduce((a, e) => a + e.stake, 0);
  const ret = settled.reduce((a, e) => a + returned(e), 0);
  return {
    n: es.length, won: settled.filter((e) => e.result === 'ganada').length, lost: settled.filter((e) => e.result === 'perdida').length,
    voids: settled.filter((e) => e.result === 'nula').length, pending: es.length - settled.length,
    staked, ret, profit: ret - staked, pendingStake: es.filter((e) => e.result === 'pendiente').reduce((a, e) => a + e.stake, 0),
  };
}

function legState(l: HistoryLeg, fx?: Fixture): string {
  if (l.score) return `Final ${l.score}`;
  if (fx?.status === 'finalizado' && fx.score) return `Final ${fx.score.home}-${fx.score.away}`;
  if (fx?.status === 'en_juego') return fx.score ? `En juego ${fx.score.home}-${fx.score.away}` : 'En juego';
  return fmtDateTime(l.kickoff);
}

function SimpleRow({ e, fixtures }: { e: HistoryEntry; fixtures: Fixture[] }) {
  const l = e.legs[0];
  const fx = fixtures.find((f) => f.id === l.fixtureId);
  return (
    <div className="ledger-bet">
      <div className="row spread" style={{ alignItems: 'flex-start' }}>
        <div className="row gap-s" style={{ alignItems: 'flex-start' }}>
          <Mark r={e.result} size={20} />
          <div>
            <div><b>Simple del día</b> · <b>{l.selectionLabel}</b> <span className="muted small">({l.marketLabel})</span></div>
            <div className="small"><CompBadge c={l.competition} /> {l.fixtureLabel} <span className="muted">· {legState(l, fx)}</span></div>
            {e.daily?.note && <div className="tiny muted">{e.daily.note}</div>}
          </div>
        </div>
        <BetMoney e={e} />
      </div>
    </div>
  );
}

function BetMoney({ e }: { e: HistoryEntry }) {
  const p = profitOf(e);
  return (
    <div className="mono small" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
      <div>Cuota <b>{fmtOdds(e.totalOdds)}</b>{e.settledOdds && e.settledOdds !== e.totalOdds && <span className="muted"> (cobrada {fmtOdds(e.settledOdds)})</span>} · {e.stake} €</div>
      <div className="tiny muted">Prob. estimada {fmtPct(e.jointProb)}</div>
      <div>{e.result === 'pendiente' ? <span className="muted">Posible cobro {eur(e.stake * e.totalOdds, false)}</span> : <b className={p > 0 ? 'pos' : p < 0 ? 'neg' : ''}>{eur(p)}</b>}</div>
    </div>
  );
}

function ComboBlock({ e, fixtures }: { e: HistoryEntry; fixtures: Fixture[] }) {
  const def = COMBO_DEFS.find((d) => d.key === e.daily?.slot);
  const failed = e.legs.filter((l) => l.result === 'perdida');
  const hit = e.legs.filter((l) => l.result === 'ganada').length;
  return (
    <div className="ledger-bet">
      <div className="row spread" style={{ alignItems: 'flex-start' }}>
        <div className="row gap-s" style={{ alignItems: 'flex-start' }}>
          <Mark r={e.result} size={20} />
          <div>
            <div><b>Combinada cuota ≈{def?.target}</b> <span className="muted small">· {e.comboType} · {e.legs.length} selecciones · {hit}/{e.legs.length} acertadas{e.legs.some((l) => !l.result || l.result === 'pendiente') ? ' hasta ahora' : ''}</span></div>
            {failed.length > 0 && <div className="small neg">Falló: {failed.map((l) => `${l.selectionLabel} (${l.fixtureLabel}${l.score ? `, ${l.score}` : ''})`).join(' · ')}</div>}
            {e.daily?.note && <div className="tiny muted">{e.daily.note}</div>}
          </div>
        </div>
        <BetMoney e={e} />
      </div>
      <div className="tbl-wrap" style={{ marginTop: 6 }}>
        <table>
          <thead><tr><th></th><th>Partido</th><th>Apuesta</th><th className="num">Cuota</th><th className="num">P. est.</th><th>Estado</th></tr></thead>
          <tbody>
            {e.legs.map((l) => {
              const fx = fixtures.find((f) => f.id === l.fixtureId);
              return (
                <tr key={l.fixtureId + l.selectionId} style={l.result === 'perdida' ? { background: 'rgba(255,80,100,0.07)' } : undefined}>
                  <td><Mark r={l.result} /></td>
                  <td className="small"><CompBadge c={l.competition} /> {l.fixtureLabel}</td>
                  <td className="small"><b>{l.selectionLabel}</b> <span className="muted">· {l.marketLabel}</span></td>
                  <td className="num mono" title={l.estOdds ? 'Cuota aproximada (calculada con la probabilidad estimada y el margen habitual de la casa)' : undefined}>{l.estOdds ? '≈' : ''}{fmtOdds(l.odds)}</td>
                  <td className="num mono">{fmtPct(l.estimatedProb, 0)}</td>
                  <td className="small mono">{legState(l, fx)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DailyLedger() {
  const { history, ds } = useApp();
  const fixtures = ds?.fixtures ?? [];
  const log = ds?.dailyLog ?? {};
  // Solo desde el reinicio del seguimiento (lo anterior sigue guardado, pero no cuenta)
  const daily = useMemo(() => history.filter((e) => e.daily && !e.demo && inTracking(e.daily.day)), [history]);
  const days = useMemo(() => [...new Set([...daily.map((e) => e.daily!.day), ...Object.keys(log).filter(inTracking)])].sort(), [daily, log]);

  // Saldo acumulado al cerrar cada día (solo apuestas ya liquidadas)
  let run = 0;
  const perDay = days.map((d) => {
    const es = daily.filter((e) => e.daily!.day === d).sort((a, b) => slotOrder(a.daily!.slot) - slotOrder(b.daily!.slot));
    const t = tally(es.filter((e) => countsInBalance(e.daily!.slot)));
    run += t.profit;
    return { day: d, es, t, balance: run };
  });
  // El saldo solo cuenta la simple y las combinadas ≈2 y ≈5 (las demás se siguen igual, pero fuera del saldo)
  const inBal = daily.filter((e) => countsInBalance(e.daily!.slot));
  const all = tally(inBal);
  const simples = tally(inBal.filter((e) => e.kind === 'simple'));
  const combos = tally(inBal.filter((e) => e.kind === 'combinada'));
  const bySlot = DAILY_SLOTS.map((s) => ({ ...s, t: tally(daily.filter((e) => e.daily!.slot === s.key)) }));
  const chart = perDay.filter((x) => x.t.n - x.t.pending > 0).map((x) => ({ d: x.day.slice(5).split('-').reverse().join('/'), saldo: +x.balance.toFixed(2) }));
  const rec = (t: ReturnType<typeof tally>) => `${t.won} ✓ · ${t.lost} ✗${t.voids ? ` · ${t.voids} nulas` : ''}${t.pending ? ` · ${t.pending} pendientes` : ''}`;

  return (
    <div className="stack">
      <div>
        <h1>Seguimiento</h1>
        <div className="muted small">
          Cartera diaria con <b>dinero ficticio</b>: cada día la app elige <b>1 apuesta simple de {DAILY_STAKE_SIMPLE} €</b> (cuota {SIMPLE_ODDS[0].toFixed(2).replace('.', ',')}–{SIMPLE_ODDS[1].toFixed(2).replace('.', ',')}, la más segura del día; si ninguna pasa los filtros de seguridad se elige igualmente la más probable y se marca como «forzada») y <b>1 combinada de {DAILY_STAKE_COMBO} € por cada cuota</b> (≈2, 5, 10, 20 y 40). Se apuestan <b>todas, siempre</b>: si ninguna pasa los filtros, se fuerzan con las selecciones más probables (cuota ≤ 2,50 y ≥ 45 % cada una; hasta 8 en la ≈20 y 10 en la ≈40) y se marcan como «forzada». Solo falta alguna si no hay partidos suficientes ese día.
          En el saldo solo cuentan <b>la simple y las combinadas ≈2 y ≈5</b>; las de ≈10, 20 y 40 se siguen y se liquidan, pero aparte.
          Seguimiento reiniciado el {new Date(`${TRACKING_START}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}: lo anterior sigue guardado pero no cuenta en el balance.
          Se eligen solas a partir de las {DAILY_LOCK_HOUR}:00 (en GitHub, cada 15 min), solo con partidos que aún no han empezado, y después no se cambian. Se liquidan solas con el resultado final.
        </div>
      </div>

      <div className="grid g4">
        <Kpi label="Saldo de la cartera" value={eur(all.profit)} tone={tone(all.profit)} sub={`Apostado ${eur(all.staked, false)} · cobrado ${eur(all.ret, false)}`} />
        <Kpi label="Simples" value={eur(simples.profit)} tone={tone(simples.profit)} sub={rec(simples)} />
        <Kpi label="Combinadas" value={eur(combos.profit)} tone={tone(combos.profit)} sub={rec(combos)} />
        <Kpi label="En juego (pendiente)" value={eur(all.pendingStake, false)} sub={`${all.pending} apuesta(s) sin liquidar · ${days.length} día(s) de seguimiento`} />
      </div>

      <Card title="La cuenta por tipo de apuesta">
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Tipo</th><th className="num">Apuestas</th><th className="num">✓</th><th className="num">✗</th><th className="num">Pend.</th><th className="num">Apostado</th><th className="num">Cobrado</th><th className="num">Beneficio</th></tr></thead>
              <tbody>
                {bySlot.map((s) => (
                  <tr key={s.key} style={countsInBalance(s.key) ? undefined : { opacity: 0.6 }}>
                    <td>{s.label}{!countsInBalance(s.key) && <span className="tiny muted"> · fuera del saldo</span>}</td>
                    <td className="num mono">{s.t.n}</td>
                    <td className="num mono pos">{s.t.won}</td>
                    <td className="num mono neg">{s.t.lost}</td>
                    <td className="num mono muted">{s.t.pending}</td>
                    <td className="num mono">{eur(s.t.staked, false)}</td>
                    <td className="num mono">{eur(s.t.ret, false)}</td>
                    <td className={`num mono ${s.t.profit > 0 ? 'pos' : s.t.profit < 0 ? 'neg' : ''}`}><b>{eur(s.t.profit)}</b></td>
                  </tr>
                ))}
                <tr style={{ borderTop: '2px solid var(--line)' }}>
                  <td><b>Total (simple, ≈2 y ≈5)</b></td>
                  <td className="num mono"><b>{all.n}</b></td>
                  <td className="num mono pos"><b>{all.won}</b></td>
                  <td className="num mono neg"><b>{all.lost}</b></td>
                  <td className="num mono muted">{all.pending}</td>
                  <td className="num mono"><b>{eur(all.staked, false)}</b></td>
                  <td className="num mono"><b>{eur(all.ret, false)}</b></td>
                  <td className={`num mono ${all.profit > 0 ? 'pos' : all.profit < 0 ? 'neg' : ''}`}><b>{eur(all.profit)}</b></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="tiny muted" style={{ marginTop: 6 }}>Beneficio = cobrado − apostado, solo con apuestas ya liquidadas. Una nula devuelve lo apostado; en una combinada, la pata nula cuenta como cuota 1.</div>
      </Card>
      {chart.length > 0 && (
        <Card title="Saldo acumulado por día (€)">
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart}><CartesianGrid stroke="#233140" /><XAxis dataKey="d" stroke="#8b9bab" fontSize={11} /><YAxis stroke="#8b9bab" fontSize={11} width={44} /><Tooltip formatter={(v: number) => eur(v)} /><ReferenceLine y={0} stroke="#56677a" /><Line type="monotone" dataKey="saldo" name="Saldo" stroke="#2ee59d" strokeWidth={2} /></LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {!days.length && (
        <div className="banner info small">El seguimiento empieza de cero. Las apuestas de hoy se eligen en la próxima actualización del servidor (cada 30 min con el servidor encendido) a partir de las {DAILY_LOCK_HOUR}:00.</div>
      )}

      {[...perDay].reverse().map(({ day, es, t, balance }) => {
        const missing = log[day]?.missing ?? {};
        return (
          <Card key={day} title={<span>Día {dayTitle(day)}</span>} right={
            <div className="row mono small">
              <span>Apostado {eur(es.reduce((a, e) => a + e.stake, 0), false)}</span>
              <span>Beneficio del día <b className={t.profit > 0 ? 'pos' : t.profit < 0 ? 'neg' : ''}>{eur(t.profit)}</b>{t.pending ? <span className="muted"> ({t.pending} pend.)</span> : null}</span>
              <span>Saldo acumulado <b className={balance > 0 ? 'pos' : balance < 0 ? 'neg' : ''}>{eur(balance)}</b></span>
            </div>
          }>
            <div className="stack" style={{ gap: 10 }}>
              {log[day] && <div className="tiny muted">Apuestas elegidas el {fmtDateTime(log[day].lockedAt)} · {rec(t)}</div>}
              {es.map((e) => (e.kind === 'simple' ? <SimpleRow key={e.id} e={e} fixtures={fixtures} /> : <ComboBlock key={e.id} e={e} fixtures={fixtures} />))}
              {Object.entries(missing).sort((a, b) => slotOrder(a[0]) - slotOrder(b[0])).map(([slot, why]) => (
                <div key={slot} className="small muted">— <b>{slotLabel(slot)}</b>: sin apuesta este día. {why}</div>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

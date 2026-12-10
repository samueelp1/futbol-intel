// Resultados: el seguimiento honesto de todas las apuestas publicadas (dinero ficticio)
// y «Mis apuestas», el control personal de las que cada uno ha hecho de verdad.
import { useRef, useState } from 'react';
import type { PubBet, PublicData, Result } from './data';
import { dayTitle, eur, odds, pct, time } from './format';
import { cloudEnabled, useAccount } from './cloud';
import { betKey, clearMyBets, exportMyBets, importMyBets, myProfit, useMyBets, type MyBet } from './mine';
import { Empty, MineControl, ResultMark, Section, TIER } from './ui';

/** Pestañas: todas las de la web · solo las mías. */
function ResultTabs({ mine }: { mine: boolean }) {
  const n = useMyBets().length;
  return (
    <div className="seg" role="tablist" aria-label="Qué apuestas ver">
      <a role="tab" aria-selected={!mine} href="#/resultados" className={mine ? '' : 'on'}>Todas las de la web</a>
      <a role="tab" aria-selected={mine} href="#/resultados/mias" className={mine ? 'on' : ''}>Mis apuestas{n ? <span className="seg-n">{n}</span> : null}</a>
    </div>
  );
}

/** ¿Cuenta en el balance? (las antiguas sin el campo, sí) */
const counts = (b: PubBet) => b.counts !== false;

function stats(bets: PubBet[]) {
  const settled = bets.filter((b) => b.result !== 'pendiente');
  const counted = settled.filter((b) => b.result !== 'nula');
  const staked = counted.reduce((s, b) => s + b.stake, 0);
  const profit = settled.reduce((s, b) => s + b.profit, 0);
  const won = settled.filter((b) => b.result === 'ganada').length;
  return { n: bets.length, settled: settled.length, counted: counted.length, won, staked, profit, roi: staked ? profit / staked : 0 };
}

function BalanceChart({ bets }: { bets: { day: string; result: Result; profit: number }[] }) {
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

export function Results({ data, mine = false }: { data: PublicData; mine?: boolean }) {
  return (
    <>
      <div className="page-head">
        <h1>Resultados</h1>
        <ResultTabs mine={mine} />
      </div>
      {mine ? <MyResults data={data} /> : <WebResults data={data} />}
    </>
  );
}

function WebResults({ data }: { data: PublicData }) {
  const bets = data.bets;
  if (!bets.length) return <Empty icon="📊">{data.trackingSince ? `Seguimiento reiniciado el ${new Date(`${data.trackingSince}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })} con la nueva forma de hacer las combinadas. Las primeras apuestas salen a las ${data.pickHour}:00 del próximo día con partidos.` : 'Todavía no hay apuestas publicadas. Vuelve mañana.'}</Empty>;
  // El balance solo cuenta la simple y las combinadas ≈2 y ≈5; el resto se enseña igual, pero aparte
  const inBal = bets.filter(counts);
  const s = stats(inBal);
  const days = [...new Set(bets.map((b) => b.day))].sort().reverse();
  const first = days[days.length - 1];
  const types = [...new Map(bets.map((b) => [b.slot, b.title])).entries()];
  const order = ['simple', 'conservadora', 'equilibrada', 'intermedia', 'arriesgada', 'muy_arriesgada'];
  types.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));

  return (
    <>
      <p className="sec-sub">Todas las apuestas que hemos publicado{data.trackingSince ? ` desde el ${new Date(`${data.trackingSince}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}` : ''}, acertadas y falladas, sin borrar ninguna.{data.trackingSince ? ' Ese día reiniciamos el seguimiento al cambiar la forma de hacer las combinadas; las de antes no cuentan en este balance.' : ''} Las seguimos con <b>dinero ficticio</b>, y en el balance solo cuentan <b>la simple ({data.stakes.simple} €) y las combinadas ≈2 y ≈5 ({data.stakes.combo} € cada una)</b>. Las de ≈10, ≈20 y ≈40 se publican y se cierran igual, pero no suman ni restan. Las cuotas con <b>≈</b> son aproximadas (ambos marcan, goles y córneres: Winamax no las publica en nuestras fuentes), así que en esas apuestas el balance también es aproximado. Para llevar la cuenta de las que tú hayas hecho, usa <a href="#/resultados/mias">Mis apuestas</a>.</p>
      {days.length < 30 && <p className="note">Llevamos {days.length} {days.length === 1 ? 'día' : 'días'} de seguimiento (desde el {new Date(`${first}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}). Es poco tiempo: unos pocos días buenos o malos no demuestran nada.</p>}

      <div className="kpis">
        <div className="kpi"><span>Balance</span><b className={s.profit > 0 ? 'pos' : s.profit < 0 ? 'neg' : ''}>{eur(s.profit, true)}</b><small>de {eur(s.staked)} apostados</small></div>
        <div className="kpi"><span>Acertadas</span><b>{s.won} de {s.counted}</b><small>{s.counted ? pct(s.won / s.counted) : '—'} de las apuestas cerradas</small></div>
        <div className="kpi"><span>Rentabilidad</span><b className={s.roi > 0 ? 'pos' : s.roi < 0 ? 'neg' : ''}>{s.staked ? `${s.roi > 0 ? '+' : ''}${Math.round(s.roi * 100)} %` : '—'}</b><small>ganado o perdido por cada 100 € apostados</small></div>
        <div className="kpi"><span>Pendientes</span><b>{s.n - s.settled}</b><small>se cierran solas al acabar los partidos</small></div>
      </div>

      <BalanceChart bets={inBal} />

      <Section title="Por tipo de apuesta">
        <div className="card table-card">
          <table className="rtable">
            <thead><tr><th>Apuesta</th><th>Acertadas</th><th>Balance</th></tr></thead>
            <tbody>
              {types.map(([slot, title]) => {
                const sb = bets.filter((b) => b.slot === slot);
                const t = stats(sb);
                return <tr key={slot} className={sb.some(counts) ? '' : 'off-bal'}><td>{title}{!sb.some(counts) && <span className="muted small"> · fuera del balance</span>}</td><td>{t.won} de {t.counted}</td><td className={t.profit > 0 ? 'pos' : t.profit < 0 ? 'neg' : ''}>{eur(t.profit, true)}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Día a día">
        <div className="days">
          {days.map((d) => {
            const dayBets = bets.filter((b) => b.day === d);
            const ds = stats(dayBets.filter(counts));
            return (
              <div key={d} className="day card">
                <div className="day-head">
                  <b>{dayTitle(d, data.today)}</b>
                  <span>{ds.settled ? <>{ds.won}/{ds.counted} · <span className={ds.profit > 0 ? 'pos' : ds.profit < 0 ? 'neg' : ''}>{eur(ds.profit, true)}</span></> : 'En juego'}</span>
                </div>
                {dayBets.map((b) => (
                  <details key={b.slot} className={`dbet${counts(b) ? '' : ' off-bal'}`}>
                    <summary>
                      <ResultMark r={b.result} />
                      <span className="dbet-title">{b.title}{b.tier !== 'normal' && <span className="muted small"> · {TIER[b.tier].text.toLowerCase()}</span>}{!counts(b) && <span className="muted small"> · no cuenta</span>}</span>
                      <span className="dbet-odds">{b.legs.some((l) => l.est) ? '≈' : ''}{odds(b.odds)}</span>
                      <span className={`dbet-profit ${b.profit > 0 ? 'pos' : b.profit < 0 ? 'neg' : 'muted'}`}>{b.result === 'pendiente' ? `${b.stake} €` : eur(b.profit, true)}</span>
                    </summary>
                    <ul className="dlegs">
                      {b.legs.map((l, i) => (
                        <li key={i}>
                          <ResultMark r={l.result ?? (b.legs.length === 1 ? b.result : undefined)} />
                          <span><b>{l.pick}</b> <span className="muted">({l.est ? '≈' : ''}{odds(l.odds)})</span><br /><span className="muted small">{l.match} · {time(l.kickoff)}{l.score ? ` · terminó ${l.score}` : ''}</span></span>
                        </li>
                      ))}
                    </ul>
                    <div className="dmine"><MineControl bet={b} compact /></div>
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

/** Una apuesta mía como apuesta publicada (si ya no está en los datos, se rehace con lo guardado). */
function asPub(m: MyBet, data: PublicData): PubBet {
  return data.bets.find((b) => betKey(b) === m.key) ?? {
    day: m.day, slot: m.slot, title: m.title, kind: 'simple', tier: 'normal', stake: 0,
    odds: m.finalOdds ?? m.pubOdds, prob: 0, result: m.result, profit: 0, legs: [],
  };
}

function MyResults({ data }: { data: PublicData }) {
  const raw = useMyBets();
  const acc = useAccount();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  // Resultado al día con los datos publicados (también se guarda en el navegador al cargar la web)
  const list = raw.map((m) => {
    const b = data.bets.find((x) => betKey(x) === m.key);
    const cur: MyBet = b ? { ...m, result: b.result, finalOdds: b.result === 'pendiente' ? undefined : b.odds } : m;
    return { m: cur, profit: myProfit(cur), pub: asPub(cur, data) };
  });
  const todayToAdd = data.bets.filter((b) => b.day === data.today && !raw.some((m) => m.key === betKey(b)));

  const settled = list.filter((x) => x.m.result !== 'pendiente');
  const counted = settled.filter((x) => x.m.result !== 'nula');
  const staked = counted.reduce((s, x) => s + x.m.stake, 0);
  const profit = settled.reduce((s, x) => s + x.profit, 0);
  const won = counted.filter((x) => x.m.result === 'ganada').length;
  const pending = list.filter((x) => x.m.result === 'pendiente');
  const inPlay = pending.reduce((s, x) => s + x.m.stake, 0);
  const potential = pending.reduce((s, x) => s + x.m.stake * x.m.odds, 0);
  const roi = staked ? profit / staked : 0;
  const days = [...new Set(list.map((x) => x.m.day))].sort().reverse();
  const order = ['simple', 'conservadora', 'equilibrada', 'intermedia', 'arriesgada', 'muy_arriesgada'];

  const onImport = async (f?: File) => {
    if (!f) return;
    try {
      const n = await importMyBets(f);
      setMsg(`Copia restaurada: ${n} ${n === 1 ? 'apuesta' : 'apuestas'}.`);
    } catch {
      setMsg('Ese archivo no es una copia de «Mis apuestas».');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const addToday = todayToAdd.length > 0 && (
    <Section title="¿Has hecho alguna de hoy?" sub="Apúntala aquí mismo.">
      <div className="card add-today">
        {todayToAdd.map((b) => (
          <div key={b.slot} className="add-row">
            <div className="add-info"><b>{b.title} <span className="dbet-odds">· {odds(b.odds)}</span></b><span className="muted small">{b.legs.map((l) => l.pick).join(' + ')}</span></div>
            <MineControl bet={b} compact />
          </div>
        ))}
      </div>
    </Section>
  );

  return (
    <>
      <p className="sec-sub">Solo las apuestas de la web que <b>tú has hecho</b>, con tu dinero y tu cuota. Pulsa <b>«＋ La he apostado»</b> en cualquier apuesta (en Hoy o en el día a día de la web) y apunta cuánto pusiste. Los resultados se ponen solos al acabar los partidos.</p>
      {cloudEnabled && acc.status !== 'in' && (
        <div className="cloud-banner">
          <span><b>Crea una cuenta gratis</b> para no perder tus apuestas y verlas en el móvil y en el ordenador.</span>
          <a className="btn-s primary" href="#/cuenta">Entrar o crear cuenta</a>
        </div>
      )}

      {list.length === 0 ? (
        <>
          <Empty icon="🧾">Todavía no has apuntado ninguna apuesta. Cuando hagas una de las nuestras, pulsa <b>«＋ La he apostado»</b> y pon cuánto has jugado: aquí verás tu balance real, separado del seguimiento de la web.</Empty>
          {addToday}
        </>
      ) : (
        <>
          <div className="kpis">
            <div className="kpi"><span>Mi balance</span><b className={profit > 0 ? 'pos' : profit < 0 ? 'neg' : ''}>{eur(profit, true)}</b><small>de {eur(staked)} apostados en apuestas cerradas</small></div>
            <div className="kpi"><span>Acertadas</span><b>{won} de {counted.length}</b><small>{counted.length ? pct(won / counted.length) : '—'} de mis apuestas cerradas</small></div>
            <div className="kpi"><span>Rentabilidad</span><b className={roi > 0 ? 'pos' : roi < 0 ? 'neg' : ''}>{staked ? `${roi > 0 ? '+' : ''}${Math.round(roi * 100)} %` : '—'}</b><small>ganado o perdido por cada 100 € apostados</small></div>
            <div className="kpi"><span>En juego</span><b>{eur(inPlay)}</b><small>{pending.length ? `${pending.length} pendientes · cobrarías hasta ${eur(potential)}` : 'nada pendiente'}</small></div>
          </div>

          <BalanceChart bets={list.map((x) => ({ day: x.m.day, result: x.m.result, profit: x.profit }))} />

          {addToday}

          <Section title="Mis apuestas día a día">
            <div className="days">
              {days.map((d) => {
                const dl = list.filter((x) => x.m.day === d).sort((a, b) => order.indexOf(a.m.slot) - order.indexOf(b.m.slot));
                const dSettled = dl.filter((x) => x.m.result !== 'pendiente');
                const dProfit = dSettled.reduce((s, x) => s + x.profit, 0);
                const dStake = dl.reduce((s, x) => s + x.m.stake, 0);
                return (
                  <div key={d} className="day card">
                    <div className="day-head">
                      <b>{dayTitle(d, data.today)}</b>
                      <span className="dh-r" title={`${eur(dStake)} apostados`}>{dSettled.length ? <span className={dProfit > 0 ? 'pos' : dProfit < 0 ? 'neg' : ''}>{eur(dProfit, true)}</span> : <span className="muted">{eur(dStake)} en juego</span>}</span>
                    </div>
                    {dl.map(({ m, pub }) => (
                      <div key={m.key} className="my-row">
                        <ResultMark r={m.result} />
                        <div className="my-main">
                          <div className="my-title">{m.title}</div>
                          {m.picks && <div className="muted small">{m.picks}</div>}
                          <MineControl bet={pub} compact />
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </Section>
        </>
      )}

      <Section title="Tus datos" sub={acc.status === 'in'
        ? <>Se guardan en tu cuenta (<a href="#/cuenta">{acc.email}</a>): solo tú puedes verlas y las tienes en cualquier dispositivo en el que entres. También puedes descargar una copia.</>
        : <>Se guardan solo en este navegador: no se envían a ningún sitio y nadie más los ve. Si borras los datos del navegador o cambias de móvil, se pierden; {cloudEnabled ? <><a href="#/cuenta">crea una cuenta</a> o descarga una copia de vez en cuando.</> : 'descarga una copia de vez en cuando.'}</>}>
        <div className="backup">
          <button type="button" className="btn-s" onClick={exportMyBets} disabled={!list.length}>Descargar copia</button>
          <button type="button" className="btn-s" onClick={() => fileRef.current?.click()}>Restaurar copia</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
          {list.length > 0 && <button type="button" className="btn-s danger" onClick={() => { if (confirm(acc.status === 'in' ? '¿Borrar todas tus apuestas apuntadas, también de tu cuenta? No se puede deshacer (salvo que tengas una copia).' : '¿Borrar todas tus apuestas apuntadas? No se puede deshacer (salvo que tengas una copia).')) clearMyBets(); }}>Borrar todo</button>}
        </div>
        {msg && <p className="note">{msg}</p>}
      </Section>
    </>
  );
}

// «Mi seguimiento»: cada usuario lleva la cuenta de las apuestas que hace él, con su dinero, sus importes y su cuota.
import { useRef, useState, type FormEvent } from 'react';
import type { PubBet, PublicData } from './data';
import { dayTitle, eur, limpio, odds, pct } from './format';
import { cloudEnabled, useAccount } from './cloud';
import { autoTrack, betKey, clearMyBets, exportMyBets, importMyBets, myProfit, parseNum, useMyBets, usePrefs, writePrefs, type MyBet, type Prefs } from './mine';
import { BalanceChart, GroupTable, roiText, sign, slotIdx, SLOTS, summary } from './stats';
import { Empty, MineControl, ResultMark, Section } from './ui';

/** Una apuesta mía como apuesta publicada (si ya no está en los datos, se rehace con lo guardado). */
function asPub(m: MyBet, data: PublicData): PubBet {
  return data.bets.find((b) => betKey(b) === m.key) ?? {
    day: m.day, slot: m.slot, title: m.title, kind: 'simple', tier: 'normal',
    odds: m.finalOdds ?? m.pubOdds, prob: 0, result: m.result, legs: [],
  };
}
const num = (x?: number) => (x ? String(x).replace('.', ',') : '');
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

/** Formulario de personalización: dinero inicial, importe por tipo, qué se apunta solo y desde cuándo cuenta. */
function Settings({ prefs, data, onDone }: { prefs: Prefs; data: PublicData; onDone: () => void }) {
  const [bank, setBank] = useState(num(prefs.bank));
  const [from, setFrom] = useState(prefs.from ?? '');
  const [stakes, setStakes] = useState<Record<string, string>>(() => Object.fromEntries(SLOTS.map(([k]) => [k, num(prefs.stakes[k])])));
  const [auto, setAuto] = useState<Record<string, boolean>>(() => Object.fromEntries(SLOTS.map(([k]) => [k, !!prefs.follow[k]])));
  const [err, setErr] = useState('');

  const save = (e: FormEvent) => {
    e.preventDefault();
    const b = bank.trim() ? parseNum(bank) : undefined;
    if (b !== undefined && !(b > 0 && b <= 1e7)) return setErr('El dinero inicial tiene que ser un número mayor que 0 (por ejemplo 100).');
    const st: Record<string, number> = {}, follow: Record<string, string> = {};
    const now = new Date().toISOString();
    for (const [k, title] of SLOTS) {
      if (stakes[k].trim()) {
        const v = parseNum(stakes[k]);
        if (!(v > 0 && v <= 100000)) return setErr(`Revisa el importe de «${title}» (por ejemplo 5 o 2,50).`);
        st[k] = Math.round(v * 100) / 100;
      }
      if (auto[k]) {
        if (!st[k]) return setErr(`Para apuntar sola «${title}» tienes que poner un importe.`);
        follow[k] = prefs.follow[k] ?? now;
      }
    }
    writePrefs({ ...prefs, bank: b, from: from || undefined, stakes: st, follow, editedAt: now });
    autoTrack(data);
    onDone();
  };

  return (
    <form className="card auth-form prefs" onSubmit={save}>
      <div className="prefs-top">
        <label className="field"><span>Dinero inicial (€)</span><input inputMode="decimal" placeholder="100" value={bank} onChange={(e) => setBank(e.target.value)} /></label>
        <label className="field"><span>Contar desde</span><input type="date" max={data.today} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      </div>
      <div className="prefs-rows">
        <div className="prefs-row prefs-head"><span>Apuesta</span><span>Importe</span><span>Apuntar sola</span></div>
        {SLOTS.map(([k, title]) => (
          <div key={k} className="prefs-row">
            <span>{title}</span>
            <span className="inp"><input inputMode="decimal" placeholder="—" aria-label={`Importe de ${title} en euros`} value={stakes[k]} onChange={(e) => setStakes({ ...stakes, [k]: e.target.value })} /><i>€</i></span>
            <input type="checkbox" aria-label={`Apuntar sola ${title}`} checked={auto[k]} onChange={(e) => setAuto({ ...auto, [k]: e.target.checked })} />
          </div>
        ))}
      </div>
      <p className="mine-hint"><b>Importe:</b> sale ya escrito al apuntar una apuesta. <b>Apuntar sola:</b> cuando entres en la web, se añaden las apuestas nuevas de ese tipo con tu importe y la cuota publicada, sin contar las que ya habían empezado al activarlo. La web no apuesta por ti: si no la has hecho de verdad, quítala.</p>
      {err && <p className="mine-err" role="alert">{err}</p>}
      <div className="mine-actions">
        <button type="submit" className="btn-s primary">Guardar</button>
        <button type="button" className="btn-s" onClick={onDone}>Cancelar</button>
      </div>
    </form>
  );
}

export function Tracking({ data }: { data: PublicData }) {
  const raw = useMyBets();
  const prefs = usePrefs();
  const acc = useAccount();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState(false);
  // Resultado al día con los datos publicados (también se guarda en el navegador al cargar la web)
  const all = raw.map((m) => {
    const b = data.bets.find((x) => betKey(x) === m.key);
    const cur: MyBet = b ? { ...m, result: b.result, finalOdds: b.result === 'pendiente' ? undefined : b.odds } : m;
    return { m: cur, day: cur.day, result: cur.result, stake: cur.stake, profit: myProfit(cur), pub: asPub(cur, data) };
  });
  const list = prefs.from ? all.filter((x) => x.day >= prefs.from!) : all;
  const hidden = all.length - list.length;
  const t = summary(list);
  const inPlay = t.pending.reduce((s, x) => s + x.stake, 0);
  const potential = list.filter((x) => x.result === 'pendiente').reduce((s, x) => s + x.m.stake * x.m.odds, 0);
  const days = [...new Set(list.map((x) => x.day))].sort().reverse();
  const yesterday = new Date(new Date(`${data.today}T12:00:00`).getTime() - 86400e3).toLocaleDateString('sv-SE');
  const toAdd = data.bets.filter((b) => (b.day === data.today || b.day === yesterday) && !raw.some((m) => m.key === betKey(b)));
  const autoN = Object.keys(prefs.follow).length;
  const custom = !!prefs.editedAt;

  const onImport = async (f?: File) => {
    if (!f) return;
    try {
      const n = await importMyBets(f);
      setMsg(`Copia restaurada: ${n} ${n === 1 ? 'apuesta' : 'apuestas'}.`);
    } catch {
      setMsg('Ese archivo no es una copia de «Mi seguimiento».');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <>
      <div className="page-head">
        <h1>Mi seguimiento</h1>
        <p className="sec-sub">Las apuestas que <b>tú haces</b>, con tu dinero y tu cuota. Solo lo ves tú. Los resultados se ponen solos al acabar los partidos.</p>
      </div>
      {cloudEnabled && acc.status !== 'in' && (
        <div className="cloud-banner">
          <span><b>Crea una cuenta</b> para no perder tu seguimiento y verlo en el móvil y en el ordenador.</span>
          <a className="btn-s primary" href="#/cuenta">Entrar o crear cuenta</a>
        </div>
      )}

      {edit ? <Section title="Personalizar"><Settings prefs={prefs} data={data} onDone={() => setEdit(false)} /></Section> : (
        <div className="cloud-banner prefs-bar">
          <span>{custom
            ? <>{autoN ? <b>{autoN} {autoN === 1 ? 'tipo se apunta solo' : 'tipos se apuntan solos'}</b> : 'Apuntas las apuestas a mano'}{prefs.from ? <> · cuenta desde el {shortDay(prefs.from)}</> : null}{hidden ? <> · {hidden} anteriores guardadas sin contar</> : null}</>
            : <><b>Hazlo tuyo:</b> pon tu dinero inicial, cuánto apuestas en cada tipo y cuáles quieres que se apunten solos.</>}</span>
          <button type="button" className={`btn-s${custom ? '' : ' primary'}`} onClick={() => setEdit(true)}>Personalizar</button>
        </div>
      )}

      {list.length === 0 ? (
        <Empty icon="🧾">Todavía no hay apuestas en tu seguimiento. Cuando hagas una de las nuestras, pulsa <b>«＋ La he apostado»</b> y pon cuánto has jugado: aquí verás tu balance real.</Empty>
      ) : (
        <>
          <div className="kpis">
            {prefs.bank ? <div className="kpi"><span>Mi dinero</span><b>{eur(prefs.bank + t.profit)}</b><small><span className={sign(t.profit)}>{eur(t.profit, true)}</span> desde {eur(prefs.bank)}</small></div>
              : <div className="kpi"><span>Mi balance</span><b className={sign(t.profit)}>{eur(t.profit, true)}</b><small>de {eur(t.staked)} apostados en apuestas cerradas</small></div>}
            <div className="kpi"><span>Acertadas</span><b>{t.won} de {t.closed}</b><small>{t.closed ? pct(t.won / t.closed) : '—'} de mis apuestas cerradas</small></div>
            <div className="kpi"><span>Rentabilidad</span><b className={sign(t.roi)}>{roiText(t)}</b><small>ganado o perdido por cada 100 € apostados</small></div>
            <div className="kpi"><span>En juego</span><b>{eur(inPlay)}</b><small>{t.pending.length ? `${t.pending.length} pendientes · cobrarías hasta ${eur(potential)}` : 'nada pendiente'}</small></div>
          </div>
          <BalanceChart bets={list} />
        </>
      )}

      {toAdd.length > 0 && (
        <Section title="¿Has hecho alguna de estas?" sub="Las de hoy y las de ayer que no has apuntado.">
          <div className="card add-today">
            {toAdd.map((b) => (
              <div key={betKey(b)} className="add-row">
                <div className="add-info"><b>{limpio(b.title)} <span className="dbet-odds">· {odds(b.odds)}</span>{b.day !== data.today && <span className="muted small"> · ayer</span>}</b><span className="muted small">{b.legs.map((l) => l.pick).join(' + ')}</span></div>
                <MineControl bet={b} compact />
              </div>
            ))}
          </div>
        </Section>
      )}

      {list.length > 0 && (
        <>
          <Section title="Por tipo de apuesta">
            <GroupTable head="Apuesta" groups={SLOTS.filter(([k]) => list.some((x) => x.m.slot === k)).map(([k, title]) => ({ key: k, title, rows: list.filter((x) => x.m.slot === k) }))} />
          </Section>
          <Section title="Día a día">
            <div className="days">
              {days.map((d) => {
                const dl = list.filter((x) => x.day === d).sort((a, b) => slotIdx(a.m.slot) - slotIdx(b.m.slot));
                const ds = summary(dl);
                const dStake = dl.reduce((s, x) => s + x.stake, 0);
                return (
                  <div key={d} className="day card">
                    <div className="day-head">
                      <b>{dayTitle(d, data.today)}</b>
                      <span className="dh-r" title={`${eur(dStake)} apostados`}>{dl.length > ds.pending.length ? <span className={sign(ds.profit)}>{eur(ds.profit, true)}</span> : <span className="muted">{eur(dStake)} en juego</span>}</span>
                    </div>
                    {dl.map(({ m, pub }) => (
                      <div key={m.key} className="my-row">
                        <ResultMark r={m.result} />
                        <div className="my-main">
                          <div className="my-title">{limpio(m.title)}{m.auto && <span className="muted small"> · apuntada sola</span>}</div>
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
        ? <>Se guardan en tu cuenta (<a href="#/cuenta">{acc.email}</a>): solo tú puedes verlos y los tienes en cualquier dispositivo en el que entres. También puedes descargar una copia.</>
        : <>Se guardan solo en este navegador: no se envían a ningún sitio y nadie más los ve. Si borras los datos del navegador o cambias de móvil, se pierden; {cloudEnabled ? <><a href="#/cuenta">crea una cuenta</a> o descarga una copia de vez en cuando.</> : 'descarga una copia de vez en cuando.'}</>}>
        <div className="backup">
          <button type="button" className="btn-s" onClick={exportMyBets} disabled={!raw.length}>Descargar copia</button>
          <button type="button" className="btn-s" onClick={() => fileRef.current?.click()}>Restaurar copia</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
          {raw.length > 0 && <button type="button" className="btn-s danger" onClick={() => { if (confirm(acc.status === 'in' ? '¿Borrar todas tus apuestas apuntadas, también de tu cuenta? No se puede deshacer (salvo que tengas una copia).' : '¿Borrar todas tus apuestas apuntadas? No se puede deshacer (salvo que tengas una copia).')) clearMyBets(); }}>Borrar todo</button>}
        </div>
        {msg && <p className="note">{msg}</p>}
      </Section>
    </>
  );
}

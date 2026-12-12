// Zona de administrador (#/admin): el seguimiento completo de la web, que el público no ve.
// Los datos llegan cifrados y solo se abren con la clave del administrador (ver admin.ts).
import { useEffect, useState, type FormEvent } from 'react';
import { ADMIN_EVENT, adminSaved, closeAdmin, openAdmin, reloadAdmin } from './admin';
import type { AdminBet, AdminData } from './data';
import { dayTitle, eur, odds, pct, time } from './format';
import { parseNum } from './mine';
import { BalanceChart, GroupTable, roiText, sign, slotIdx, SLOTS, summary, type Row } from './stats';
import { Empty, ResultMark, Section, TIER } from './ui';

export function useAdminOpen(): boolean {
  const [on, setOn] = useState(() => !!adminSaved());
  useEffect(() => {
    const f = () => setOn(!!adminSaved());
    window.addEventListener(ADMIN_EVENT, f);
    window.addEventListener('storage', f);
    return () => { window.removeEventListener(ADMIN_EVENT, f); window.removeEventListener('storage', f); };
  }, []);
  return on;
}

const ERR: Record<string, string> = {
  clave: 'Esa clave no es correcta.',
  red: 'No se han podido cargar los datos. Comprueba la conexión y vuelve a probar.',
  'sin-configurar': 'La zona de administrador todavía no está activada: falta el secreto ADMIN_KEY en GitHub (mínimo 14 caracteres) o volver a publicar la web.',
};

export function Admin({ version }: { version: string }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const saved = useAdminOpen();

  // Con la clave ya guardada en este dispositivo, se abre sola y se renueva con cada actualización de la web
  useEffect(() => {
    if (!adminSaved()) return;
    let live = true;
    reloadAdmin().then((d) => { if (live) { setData(d); setErr(''); } }).catch((e) => {
      if (!live) return;
      const k = (e as Error).message;
      if (k === 'clave') { closeAdmin(); setData(null); setErr('La clave ha cambiado: escríbela de nuevo.'); } else setErr(ERR[k] ?? ERR.red);
    });
    return () => { live = false; };
  }, [version]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      setData(await openAdmin(pass));
      setPass('');
    } catch (x) {
      setErr(ERR[(x as Error).message] ?? ERR.red);
    } finally {
      setBusy(false);
    }
  };

  if (data) return <AdminTracking data={data} onClose={() => { closeAdmin(); setData(null); }} />;
  return (
    <>
      <div className="page-head"><h1>Administrador</h1><p className="sec-sub">Zona privada.</p></div>
      {saved && !err ? <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div> : (
        <div className="card auth">
          <form className="auth-form" onSubmit={submit}>
            <label className="field"><span>Clave de administrador</span><input type="password" autoComplete="current-password" required value={pass} onChange={(e) => setPass(e.target.value)} /></label>
            {err && <p className="mine-err" role="alert">{err}</p>}
            <button type="submit" className="btn-s primary big" disabled={busy || !pass}>{busy ? 'Un momento…' : 'Entrar'}</button>
          </form>
        </div>
      )}
    </>
  );
}

interface View { from: string; to: string; on: Record<string, boolean>; stakes: Record<string, string> }
const VIEW = 'fi.admin.vista';
const defView = (d: AdminData): View => ({
  from: d.trackingSince, to: '',
  on: Object.fromEntries(SLOTS.map(([k], i) => [k, i < 3])),
  stakes: Object.fromEntries(SLOTS.map(([k]) => [k, String(k === 'simple' ? d.stakes.simple : d.stakes.combo)])),
});
function readView(d: AdminData): View {
  const def = defView(d);
  try {
    const v = JSON.parse(localStorage.getItem(VIEW) ?? '{}');
    return { from: v.from || def.from, to: v.to || '', on: { ...def.on, ...v.on }, stakes: { ...def.stakes, ...v.stakes } };
  } catch {
    return def;
  }
}

type R = Row & { b: AdminBet };

function AdminTracking({ data, onClose }: { data: AdminData; onClose: () => void }) {
  const [view, setView0] = useState(() => readView(data));
  const setView = (v: View) => {
    setView0(v);
    try { localStorage.setItem(VIEW, JSON.stringify(v)); } catch { /* sin almacenamiento */ }
  };
  const rows: R[] = data.bets
    .filter((b) => b.day >= view.from && (!view.to || b.day <= view.to))
    .map((b) => {
      const s = parseNum(view.stakes[b.slot] ?? '');
      const stake = s > 0 ? s : b.stake;
      return { b, day: b.day, result: b.result, stake, profit: b.result === 'ganada' ? stake * (b.odds - 1) : b.result === 'perdida' ? -stake : 0 };
    });
  const inBal = rows.filter((r) => view.on[r.b.slot]);
  const t = summary(inBal);
  const expected = inBal.filter((r) => r.result === 'ganada' || r.result === 'perdida').reduce((s, r) => s + r.b.prob, 0);
  const days = [...new Set(rows.map((r) => r.day))].sort().reverse();

  // Balance por competición: las combinadas con varias competiciones van aparte (su resultado no se puede repartir)
  const byComp = new Map<string, R[]>();
  const legs = new Map<string, { won: number; n: number; exp: number }>();
  for (const r of inBal) {
    const c = [...new Set(r.b.legs.map((l) => l.comp))];
    const k = c.length === 1 ? c[0] : 'Varias competiciones';
    byComp.set(k, [...(byComp.get(k) ?? []), r]);
    for (const l of r.b.legs) {
      const res = l.result ?? (r.b.legs.length === 1 ? r.result : undefined);
      if (res !== 'ganada' && res !== 'perdida') continue;
      const x = legs.get(l.comp) ?? { won: 0, n: 0, exp: 0 };
      legs.set(l.comp, { won: x.won + (res === 'ganada' ? 1 : 0), n: x.n + 1, exp: x.exp + l.prob });
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Administrador</h1>
        <p className="sec-sub">El seguimiento de la web con dinero ficticio. Solo se ve con tu clave. Tus apuestas personales van aparte, en <a href="#/seguimiento">Mi seguimiento</a>.</p>
      </div>

      <details className="card admin-view">
        <summary><b>Qué cuenta en el balance:</b> <span className="muted">{SLOTS.filter(([k]) => view.on[k]).map(([, n]) => n.replace('Combinada cuota ', '').replace(' del día', '')).join(' · ') || 'nada'}</span></summary>
        <div className="prefs-top">
          <label className="field"><span>Desde</span><input type="date" min={data.trackingSince} max={data.today} value={view.from} onChange={(e) => setView({ ...view, from: e.target.value || data.trackingSince })} /></label>
          <label className="field"><span>Hasta</span><input type="date" min={view.from} max={data.today} value={view.to} onChange={(e) => setView({ ...view, to: e.target.value })} /></label>
        </div>
        <div className="prefs-rows">
          <div className="prefs-row prefs-head"><span>Apuesta</span><span>Importe</span><span>Cuenta</span></div>
          {SLOTS.map(([k, title]) => (
            <div key={k} className="prefs-row">
              <span>{title}</span>
              <span className="inp"><input inputMode="decimal" aria-label={`Importe de ${title} en euros`} value={view.stakes[k]} onChange={(e) => setView({ ...view, stakes: { ...view.stakes, [k]: e.target.value } })} /><i>€</i></span>
              <input type="checkbox" aria-label={`${title} cuenta en el balance`} checked={!!view.on[k]} onChange={(e) => setView({ ...view, on: { ...view.on, [k]: e.target.checked } })} />
            </div>
          ))}
        </div>
        <button type="button" className="link" onClick={() => setView(defView(data))}>Volver a lo normal (simple {data.stakes.simple} €, ≈2 y ≈5 a {data.stakes.combo} €)</button>
      </details>

      {!rows.length ? <Empty icon="📊">No hay apuestas en esas fechas.</Empty> : <>
        <div className="kpis">
          <div className="kpi"><span>Balance</span><b className={sign(t.profit)}>{eur(t.profit, true)}</b><small>de {eur(t.staked)} apostados</small></div>
          <div className="kpi"><span>Acertadas</span><b>{t.won} de {t.closed}</b><small>{t.closed ? `se esperaban ${expected.toFixed(1).replace('.', ',')} según la probabilidad` : 'ninguna cerrada'}</small></div>
          <div className="kpi"><span>Rentabilidad</span><b className={sign(t.roi)}>{roiText(t)}</b><small>por cada 100 € apostados</small></div>
          <div className="kpi"><span>Pendientes</span><b>{t.pending.length}</b><small>{eur(t.pending.reduce((s, r) => s + r.stake, 0))} en juego</small></div>
        </div>
        {days.length < 30 && <p className="note">{days.length === 1 ? 'Solo hay 1 día' : `Solo hay ${days.length} días`}: es poco para saber si el método funciona.</p>}
        <BalanceChart bets={inBal} />

        <Section title="Por tipo de apuesta">
          <GroupTable head="Apuesta" groups={SLOTS.filter(([k]) => rows.some((r) => r.b.slot === k)).map(([k, title]) => ({ key: k, title: view.on[k] ? title : `${title} (no cuenta)`, off: !view.on[k], rows: rows.filter((r) => r.b.slot === k) }))} />
        </Section>
        <Section title="Por competición" sub="Las combinadas con partidos de varias competiciones van en su propia fila.">
          <GroupTable head="Competición" groups={[...byComp].sort((a, b) => b[1].length - a[1].length).map(([k, r]) => ({ key: k, title: k, rows: r }))} />
        </Section>
        {legs.size > 0 && (
          <Section title="Selecciones por competición" sub="Cada pronóstico por separado, también los de dentro de las combinadas.">
            <div className="card table-card">
              <table className="rtable">
                <thead><tr><th>Competición</th><th>Acertadas</th><th>Esperadas</th></tr></thead>
                <tbody>{[...legs].sort((a, b) => b[1].n - a[1].n).map(([k, x]) => <tr key={k}><td>{k}</td><td>{x.won} de {x.n}<span className="muted small"> · {pct(x.won / x.n)}</span></td><td>{x.exp.toFixed(1).replace('.', ',')}</td></tr>)}</tbody>
              </table>
            </div>
          </Section>
        )}

        <Section title="Día a día">
          <div className="days">
            {days.map((d) => {
              const dr = rows.filter((r) => r.day === d).sort((a, b) => slotIdx(a.b.slot) - slotIdx(b.b.slot));
              const ds = summary(dr.filter((r) => view.on[r.b.slot]));
              return (
                <div key={d} className="day card">
                  <div className="day-head">
                    <b>{dayTitle(d, data.today)}</b>
                    <span>{ds.closed ? <>{ds.won}/{ds.closed} · <span className={sign(ds.profit)}>{eur(ds.profit, true)}</span></> : ds.pending.length ? 'En juego' : '—'}</span>
                  </div>
                  {dr.map(({ b, stake, profit }) => (
                    <details key={b.slot} className={`dbet${view.on[b.slot] ? '' : ' off-bal'}`}>
                      <summary>
                        <ResultMark r={b.result} />
                        <span className="dbet-title">{b.title}{b.tier !== 'normal' && <span className="muted small"> · {TIER[b.tier].text.toLowerCase()}</span>}{!view.on[b.slot] && <span className="muted small"> · no cuenta</span>}</span>
                        <span className="dbet-odds">{b.legs.some((l) => l.est) ? '≈' : ''}{odds(b.odds)}</span>
                        <span className={`dbet-profit ${sign(profit) || 'muted'}`}>{b.result === 'pendiente' ? eur(stake) : eur(profit, true)}</span>
                      </summary>
                      <ul className="dlegs">
                        {b.legs.map((l, i) => (
                          <li key={i}>
                            <ResultMark r={l.result ?? (b.legs.length === 1 ? b.result : undefined)} />
                            <span><b>{l.pick}</b> <span className="muted">({l.est ? '≈' : ''}{odds(l.odds)})</span><br /><span className="muted small">{l.match} · {l.comp} · {time(l.kickoff)}{l.score ? ` · terminó ${l.score}` : ''}</span></span>
                          </li>
                        ))}
                      </ul>
                      {b.why && <p className="muted small dwhy">{b.why}</p>}
                    </details>
                  ))}
                </div>
              );
            })}
          </div>
        </Section>
      </>}
      <div className="backup"><button type="button" className="btn-s" onClick={onClose}>Cerrar la zona de administrador en este dispositivo</button></div>
    </>
  );
}

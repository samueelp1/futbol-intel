// Ventana de Clientes: solo para la cuenta del administrador (lo garantizan las reglas de Firestore; aquí solo se oculta).
import { useCallback, useEffect, useState } from 'react';
import { estadoWeb } from './acceso';
import { avisoDePrueba, canalAvisos } from './avisos';
import { clavePrivada } from './admin';
import { Admin } from './AdminPage';
import { Chat } from './Chat';
import { crearClave, darAcceso, enVigor, esAdmin, escucharCuentas, leerClave, listarClientes, nuevaFecha, PLANES, quitarAcceso, type Acceso, type Ficha } from './clientes';
import { avisarCliente, errText, useAccount } from './cloud';
import { dataUrl } from './origen';
import { Empty } from './ui';

const dia = (d: Date) => d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Zona de administrador: Clientes y Seguimiento. Con cualquier otra cuenta no hay nada que ver. */
export function Zona({ version }: { version: string }) {
  const acc = useAccount();
  const [tab, setTab] = useState<'clientes' | 'seguimiento'>('clientes');
  const yo = esAdmin(acc);
  useEffect(() => { if (yo) clavePrivada().catch(() => {}); }, [yo]); // prepara el seguimiento desde la primera visita
  if (acc.status === 'loading') return <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>;
  if (!yo) return <Empty icon="🔒">Esta página es privada. <a href="#/">Volver al inicio</a></Empty>;
  return (
    <>
      <div className="seg seg-full zona" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'clientes'} className={tab === 'clientes' ? 'on' : ''} onClick={() => setTab('clientes')}>Clientes</button>
        <button type="button" role="tab" aria-selected={tab === 'seguimiento'} className={tab === 'seguimiento' ? 'on' : ''} onClick={() => setTab('seguimiento')}>Seguimiento</button>
      </div>
      {tab === 'clientes' ? <Clientes /> : <Admin version={version} />}
    </>
  );
}

function estado(a?: Acceso): { texto: string; cls: string } {
  if (!a) return { texto: 'Sin acceso', cls: 'chip-low' };
  if (!enVigor(a)) return { texto: `Caducó el ${dia(a.hasta!)}`, cls: 'chip-mid' };
  return { texto: a.hasta ? `Hasta el ${dia(a.hasta)}` : 'Ilimitado', cls: 'chip-good' };
}

function Clientes() {
  const [d, setD] = useState<{ fichas: Ficha[]; accesos: Map<string, Acceso> } | null>(null);
  const [err, setErr] = useState('');
  const [busca, setBusca] = useState('');
  const [abierto, setAbierto] = useState('');
  const cargar = useCallback(() => listarClientes().then((x) => { setD(x); setErr(''); }).catch((e) => setErr(errText(e))), []);
  useEffect(() => {
    cargar();
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar(); }, 60e3);
    const parar = escucharCuentas(cargar); // al momento cuando escribe alguien
    return () => { clearInterval(t); parar(); };
  }, [cargar]);

  const pend = (f: Ficha) => f.de === 'cliente';
  const t = (x?: Date) => x?.getTime() ?? 0;
  const lista = (d?.fichas ?? []).filter((f) => f.correo.toLowerCase().includes(busca.trim().toLowerCase()))
    .sort((a, b) => Number(pend(b)) - Number(pend(a)) || Math.max(t(b.ultimo), t(b.alta)) - Math.max(t(a.ultimo), t(a.alta)));

  return (
    <>
      <div className="page-head"><h1>Clientes</h1><p className="sec-sub">Solo lo ves tú, con tu cuenta.</p></div>
      <EstadoWeb />
      <Avisos />
      {err && <p className="mine-err" role="alert">{err}</p>}
      {!d && !err && <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>}
      {d && (
        <>
          <div className="kpis tres">
            <div className="kpi"><span>Cuentas creadas</span><b>{d.fichas.length}</b></div>
            <div className="kpi"><span>Con acceso</span><b>{d.fichas.filter((f) => enVigor(d.accesos.get(f.uid))).length}</b></div>
            <div className="kpi"><span>Sin responder</span><b>{d.fichas.filter(pend).length}</b></div>
          </div>
          {d.fichas.length > 5 && <label className="field busca"><span>Buscar por correo</span><input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>}
          {d.fichas.length === 0 && <Empty icon="👋">Todavía no se ha registrado nadie. Las cuentas nuevas aparecerán aquí.</Empty>}
          {lista.map((f) => {
            const e = estado(d.accesos.get(f.uid));
            const on = abierto === f.uid;
            return (
              <div key={f.uid} className={`card cli${on ? ' on' : ''}`}>
                <button type="button" className="cli-head" aria-expanded={on} onClick={() => setAbierto(on ? '' : f.uid)}>
                  <span className="cli-main">
                    <b>{f.correo}</b>
                    <span className="small muted">{f.resumen ? `${f.de === 'admin' ? 'Tú: ' : ''}${f.resumen}` : f.alta ? `Se registró el ${dia(f.alta)}` : ''}</span>
                  </span>
                  <span className="cli-tags">{pend(f) && <span className="chip cli-new">Sin responder</span>}<span className={`chip ${e.cls}`}>{e.texto}</span></span>
                </button>
                {on && (
                  <div className="cli-body">
                    <DarAcceso f={f} a={d.accesos.get(f.uid)} onCambio={cargar} />
                    <Chat uid={f.uid} correo={f.correo} yo="admin" onEnviado={cargar} />
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

function DarAcceso({ f, a, onCambio }: { f: Ficha; a?: Acceso; onCambio: () => Promise<unknown> }) {
  const [id, setId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const plan = PLANES.find((p) => p.id === id);
  const hasta = plan && nuevaFecha(plan, a);
  const hacer = async (x: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await x(); await onCambio(); setMsg(ok); setId(''); return true; } catch (e) { setMsg(errText(e)); return false; } finally { setBusy(false); }
  };
  return (
    <div className="dar">
      <div className="dar-row">
        <select value={id} onChange={(e) => { setId(e.target.value); setMsg(''); }} aria-label="Duración del acceso">
          <option value="">Elige la duración…</option>
          {PLANES.map((p) => <option key={p.id} value={p.id}>{p.texto}</option>)}
        </select>
        <button type="button" className="btn-s primary" disabled={!plan || busy} onClick={() => plan && hacer(() => darAcceso(f, plan, hasta ?? null), 'Acceso activado. Avisándole por correo…').then((ok) => { if (ok) avisarCliente(f.uid, 'ACCESO').then((c) => setMsg(c ? 'Acceso activado. ✓ Le hemos avisado por correo.' : 'Acceso activado, pero el aviso por correo no ha salido.')); })}>{enVigor(a) ? 'Cambiar' : 'Dar acceso'}</button>
        {a && <button type="button" className="btn-s danger" disabled={busy} onClick={() => { if (confirm(`¿Quitar el acceso a ${f.correo}? Dejará de ver los pronósticos.`)) hacer(() => quitarAcceso(f.uid), 'Acceso quitado.'); }}>Quitar acceso</button>}
      </div>
      {plan && <p className="small muted">{hasta ? <>Tendrá acceso hasta el <b>{dia(hasta)}</b>{a?.hasta && enVigor(a) ? ', sumado a lo que le queda' : ''}.</> : 'Tendrá acceso para siempre, hasta que se lo quites.'}</p>}
      {msg && <p className="small" role="status">{msg}</p>}
    </div>
  );
}

/** Cómo recibir un aviso en el móvil cuando escribe un cliente. */
function Avisos() {
  const [canal, setCanal] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { leerClave().then((k) => k && canalAvisos(k)).then((c) => setCanal(c || '')).catch(() => {}); }, []);
  if (!canal) return null;
  const hacer = async (f: () => Promise<unknown>, ok: string) => { try { await f(); setMsg(ok); } catch { setMsg('No ha funcionado. Vuelve a probar.'); } };
  return (
    <details className="faq avisos">
      <summary>🔔 Avisos en el móvil</summary>
      <div className="faq-body">
        <ol>
          <li>Instala la app gratuita <b>ntfy</b> (<a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noreferrer">Android</a> · <a href="https://apps.apple.com/app/ntfy/id1625396347" target="_blank" rel="noreferrer">iPhone</a>) y permite las notificaciones.</li>
          <li>En la app, pulsa <b>+</b> y pega este canal: <code>{canal}</code> <button type="button" className="btn-s" onClick={() => hacer(() => navigator.clipboard.writeText(canal), 'Canal copiado.')}>Copiar</button></li>
          <li><button type="button" className="btn-s" onClick={() => hacer(() => avisoDePrueba(canal), 'Aviso enviado: mira el móvil.')}>Enviarme un aviso de prueba</button></li>
        </ol>
        <p className="small">Te avisa de que alguien ha escrito, sin decir quién ni qué. Puede tardar unos 15 minutos. No compartas el canal.</p>
        {msg && <p role="status">{msg}</p>}
      </div>
    </details>
  );
}

/** ¿La web está abierta o es de pago? Y los pasos que faltan para cerrarla. */
function EstadoWeb() {
  const [clave, setClave] = useState<string | null>(null);
  const [st, setSt] = useState<'' | 'abierta' | 'cerrada' | 'otra-clave'>('');
  const [msg, setMsg] = useState('');
  const mirar = useCallback(async () => {
    try {
      const [k, raw] = await Promise.all([leerClave(), fetch(dataUrl('public.json'), { cache: 'no-store' }).then((r) => r.json())]);
      setClave(k);
      setSt(await estadoWeb(raw, k));
    } catch { setMsg('No se ha podido comprobar si la web está cerrada.'); }
  }, []);
  useEffect(() => { mirar(); }, [mirar]);
  const copiar = async () => {
    try {
      const k = clave ?? await crearClave();
      setClave(k);
      await navigator.clipboard.writeText(k);
      setMsg('Clave copiada. Pégala en GitHub y no la compartas con nadie.');
    } catch (e) { setMsg(errText(e)); }
  };
  if (!st) return msg ? <p className="note">{msg}</p> : null;
  if (st === 'cerrada') return <p className="note ok">🔒 La web es <b>de pago</b>: solo entran las cuentas con acceso.</p>;
  return (
    <div className="note estado-web">
      <p>{st === 'abierta' ? <>🔓 La web está <b>abierta</b>: cualquiera ve los pronósticos. Para cerrarla:</> : <>⚠️ La clave de GitHub <b>no coincide</b> con la de Firebase: nadie puede entrar. Vuelve a guardarla:</>}</p>
      <ol>
        <li><button type="button" className="btn-s" onClick={copiar}>{clave ? 'Copiar la clave' : 'Crear y copiar la clave'}</button></li>
        <li>Guárdala en <a href="https://github.com/samueelp1/futbol-intel/settings/secrets/actions" target="_blank" rel="noreferrer">los secretos de GitHub</a> con el nombre <b>CLIENTES_KEY</b>.</li>
        <li>Se cerrará en la siguiente actualización con datos nuevos.</li>
      </ol>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

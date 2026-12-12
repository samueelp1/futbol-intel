// Lo que ve quien no tiene acceso cuando la web es de pago: qué es, qué incluye y cómo conseguirlo.
import { useState } from 'react';
import { PAGO_URL, PRECIO } from './acceso';
import { errText, refreshUser, resendVerification, useAccount } from './cloud';
import { Info } from './Info';

const INCLUYE = [
  ['La apuesta del día', 'una simple, la más probable que encontramos'],
  ['Combinadas de todo tipo', 'de cuota 2 a cuota 40, explicadas'],
  ['Todos los partidos', 'probabilidades, bajas, alineaciones y nuestra lectura'],
  ['Mi seguimiento', 'tus apuestas, tus aciertos y tu balance real'],
];

export function Portada({ comprobar }: { comprobar: () => Promise<unknown> }) {
  return (
    <>
      <div className="hero">
        <div>
          <p className="eyebrow">Pronósticos de fútbol <span className="chip chip-mid beta">Beta</span></p>
          <h1>El fútbol, explicado con datos</h1>
          <p className="hero-sub">Cada día analizamos los partidos con estadística y elegimos las apuestas que más sentido tienen. Te decimos <b>qué probabilidad tienen</b> y <b>por qué</b>, sin promesas.</p>
        </div>
      </div>
      <div className="plan card" id="acceso">
        <div className="plan-info">
          <h2>Qué incluye el acceso</h2>
          <ul className="plan-list">{INCLUYE.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ul>
        </div>
        <div className="plan-buy">
          <div className="plan-price"><b>{PRECIO} €</b><span>pago único</span></div>
          <p className="small muted">Acceso completo mientras dure la fase beta. No es una suscripción: no se te volverá a cobrar.</p>
          <Pasos comprobar={comprobar} />
        </div>
      </div>
      <Info portada />
    </>
  );
}

/** El paso que toca: crear cuenta → confirmar el correo → pagar → esperar la activación. */
function Pasos({ comprobar }: { comprobar: () => Promise<unknown> }) {
  const acc = useAccount();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg('');
    try { await f(); setMsg(ok); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  if (acc.status === 'loading') return <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>;
  if (acc.status !== 'in') {
    return (
      <>
        <a className="btn-s primary big" href="#/cuenta">Crear mi cuenta</a>
        <p className="small muted">Primero creas tu cuenta y después pagas. ¿Ya tienes acceso? <a href="#/cuenta">Entra</a>.</p>
      </>
    );
  }
  if (!acc.verified) {
    return (
      <>
        <p className="small">Te hemos enviado un correo a <b>{acc.email}</b>. Ábrelo y pulsa el enlace para confirmar que es tuyo (mira también en spam).</p>
        <button type="button" className="btn-s primary big" disabled={busy} onClick={() => hacer(refreshUser, 'Todavía no consta como confirmado.')}>Ya lo he confirmado</button>
        <button type="button" className="link" disabled={busy} onClick={() => hacer(resendVerification, 'Correo reenviado.')}>Reenviar el correo</button>
        {msg && <p className="small muted" role="status">{msg}</p>}
      </>
    );
  }
  return (
    <>
      {PAGO_URL
        ? <a className="btn-s primary big" href={PAGO_URL} target="_blank" rel="noreferrer">Pagar {PRECIO} €</a>
        : <button type="button" className="btn-s primary big" disabled>Muy pronto</button>}
      {PAGO_URL && (
        <>
          <p className="small muted">Al pagar, usa este mismo correo: <b>{acc.email}</b>. Activamos los accesos a mano, así que puede tardar unas horas.</p>
          <button type="button" className="link" disabled={busy} onClick={() => hacer(comprobar, 'Tu acceso todavía no está activado.')}>Ya he pagado: comprobar mi acceso</button>
        </>
      )}
      {msg && <p className="small muted" role="status">{msg}</p>}
    </>
  );
}

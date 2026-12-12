// «Mi cuenta»: entrar, crear cuenta, recuperar la contraseña, cerrar sesión y borrar la cuenta.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Chat } from './Chat';
import { borrarCliente, enVigor, esAdmin, leerAcceso, type Acceso } from './clientes';
import { deleteAccount, errText, refreshUser, resendVerification, resetPassword, signIn, signOut, signUp, startCloud, useAccount } from './cloud';
import { useMyBets } from './mine';

type Mode = 'entrar' | 'crear' | 'recuperar';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function Account() {
  const acc = useAccount();
  useEffect(() => { startCloud(); }, []);

  return (
    <>
      <div className="page-head">
        <h1>Mi cuenta</h1>
        <p className="sec-sub">Con una cuenta, tus apuestas apuntadas en <a href="#/seguimiento">Mi seguimiento</a> se guardan en la nube: no se pierden si borras el navegador y las ves en el móvil y en el ordenador.</p>
      </div>
      {(acc.status === 'off' || acc.status === 'loading') && <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>}
      {acc.status === 'out' && <SignForms />}
      {acc.status === 'in' && <Profile />}
      <Privacy />
    </>
  );
}

function SignForms() {
  const [mode, setMode] = useState<Mode>('entrar');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const local = useMyBets().length;

  const go = (m: Mode) => { setMode(m); setErr(''); setInfo(''); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setInfo('');
    if (mode === 'crear') {
      if (pass.length < 8) return setErr('La contraseña tiene que tener al menos 8 caracteres.');
      if (pass !== pass2) return setErr('Las dos contraseñas no coinciden.');
      if (!adult) return setErr('Para crear una cuenta tienes que confirmar que eres mayor de 18 años.');
    }
    setBusy(true);
    try {
      if (mode === 'entrar') await signIn(email, pass);
      else if (mode === 'crear') await signUp(email, pass);
      else {
        await resetPassword(email);
        setInfo('Si hay una cuenta con ese correo, te llegará un enlace para poner una contraseña nueva. Mira también en la carpeta de spam.');
      }
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card auth">
      {mode !== 'recuperar' && (
        <div className="seg seg-full" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'entrar'} className={mode === 'entrar' ? 'on' : ''} onClick={() => go('entrar')}>Entrar</button>
          <button type="button" role="tab" aria-selected={mode === 'crear'} className={mode === 'crear' ? 'on' : ''} onClick={() => go('crear')}>Crear cuenta</button>
        </div>
      )}
      {mode === 'recuperar' && <><h2>Recuperar la contraseña</h2><p className="sec-sub">Te enviamos un enlace a tu correo para poner una nueva.</p></>}
      <form onSubmit={submit} className="auth-form">
        <Field label="Correo electrónico">
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" />
        </Field>
        {mode !== 'recuperar' && (
          <Field label={mode === 'crear' ? 'Contraseña (mínimo 8 caracteres)' : 'Contraseña'}>
            <input type="password" autoComplete={mode === 'crear' ? 'new-password' : 'current-password'} required minLength={mode === 'crear' ? 8 : undefined} value={pass} onChange={(e) => setPass(e.target.value)} />
          </Field>
        )}
        {mode === 'crear' && (
          <>
            <Field label="Repite la contraseña">
              <input type="password" autoComplete="new-password" required value={pass2} onChange={(e) => setPass2(e.target.value)} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
              <span>Tengo 18 años o más y he leído <a href="#/cuenta" onClick={(e) => { e.preventDefault(); const d = document.getElementById('privacidad') as HTMLDetailsElement | null; if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth' }); } }}>qué datos se guardan</a>.</span>
            </label>
          </>
        )}
        {err && <p className="mine-err" role="alert">{err}</p>}
        {info && <p className="note ok">{info}</p>}
        <button type="submit" className="btn-s primary big" disabled={busy}>
          {busy ? 'Un momento…' : mode === 'entrar' ? 'Entrar' : mode === 'crear' ? 'Crear cuenta' : 'Enviar enlace'}
        </button>
        {mode === 'entrar' && <button type="button" className="link" onClick={() => go('recuperar')}>¿Has olvidado la contraseña?</button>}
        {mode === 'recuperar' && <button type="button" className="link" onClick={() => go('entrar')}>← Volver a entrar</button>}
        {mode !== 'recuperar' && local > 0 && <p className="mine-hint">Las {local} apuestas que tienes apuntadas en este navegador se guardarán en tu cuenta.</p>}
      </form>
    </div>
  );
}

function Profile() {
  const acc = useAccount();
  const bets = useMyBets();
  const [sent, setSent] = useState('');
  const [del, setDel] = useState(false);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [acceso, setAcceso] = useState<Acceso | null>(null);
  const uid = acc.status === 'in' ? acc.uid : '';
  useEffect(() => { if (uid) leerAcceso(uid).then(setAcceso).catch(() => {}); }, [uid]);
  if (acc.status !== 'in') return null;

  const doDelete = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await deleteAccount(pass, borrarCliente);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="card profile">
        <div className="avatar" aria-hidden="true">{(acc.email[0] ?? '?').toUpperCase()}</div>
        <div className="profile-main">
          <b className="profile-mail">{acc.email}</b>
          <span className="muted small">
            {acc.error ? <span className="neg">{acc.error}</span>
              : acc.syncing ? 'Guardando…'
              : <>✓ {bets.length} {bets.length === 1 ? 'apuesta guardada' : 'apuestas guardadas'} en tu cuenta</>}
          </span>
          {acceso && <span className="small">{!enVigor(acceso) ? 'Tu acceso ha caducado.' : acceso.hasta ? <>Acceso activo hasta el <b>{acceso.hasta.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}</b>.</> : <>Acceso activo, <b>sin caducidad</b>.</>}</span>}
        </div>
      </div>

      {!acc.verified && (
        <p className="note">
          Te hemos enviado un correo para confirmar tu dirección (mira también en spam). No es obligatorio, pero sirve para poder recuperar la contraseña.{' '}
          <button type="button" className="link" onClick={async () => { try { await resendVerification(); setSent('Correo reenviado.'); } catch (x) { setSent(errText(x)); } }}>Reenviar</button>
          {' · '}
          <button type="button" className="link" onClick={() => refreshUser().catch(() => {})}>Ya lo he confirmado</button>
          {sent && <> · {sent}</>}
        </p>
      )}

      <div className="acct-actions">
        <a className="btn-s primary" href="#/seguimiento">Ver mi seguimiento</a>
        <button type="button" className="btn-s" onClick={async () => { try { await resetPassword(acc.email); setSent('Te hemos enviado un enlace para cambiar la contraseña.'); } catch (x) { setSent(errText(x)); } }}>Cambiar contraseña</button>
        <button type="button" className="btn-s" onClick={() => signOut().catch(() => {})}>Cerrar sesión</button>
      </div>
      {acc.verified && sent && <p className="note">{sent}</p>}
      <p className="mine-hint">Al cerrar sesión, tus apuestas se quitan de este dispositivo y siguen guardadas en tu cuenta.</p>

      {!esAdmin(acc) && (
        <details className="faq" open>
          <summary>Escríbenos</summary>
          <div className="faq-body">
            <p>Dudas, fallos o tu acceso: te contestamos aquí mismo y te avisamos por correo. No escribas contraseñas ni datos de tu tarjeta.</p>
            <Chat uid={acc.uid} correo={acc.email} yo="cliente" />
          </div>
        </details>
      )}

      <details className="faq danger-zone" open={del} onToggle={(e) => setDel((e.target as HTMLDetailsElement).open)}>
        <summary>Borrar mi cuenta</summary>
        <form className="faq-body auth-form" onSubmit={doDelete}>
          <p>Se borran tu cuenta, tus mensajes, tu acceso y todas tus apuestas apuntadas, de la nube y de este dispositivo. <b>No se puede deshacer.</b> Si quieres conservarlas, descarga antes una copia en <a href="#/seguimiento">Mi seguimiento</a>.</p>
          <Field label="Escribe tu contraseña para confirmar">
            <input type="password" autoComplete="current-password" required value={pass} onChange={(e) => setPass(e.target.value)} />
          </Field>
          {err && <p className="mine-err" role="alert">{err}</p>}
          <button type="submit" className="btn-s danger-fill" disabled={busy || !pass}>{busy ? 'Borrando…' : 'Borrar mi cuenta para siempre'}</button>
        </form>
      </details>
    </>
  );
}

function Privacy() {
  return (
    <details className="faq" id="privacidad">
      <summary>Qué datos se guardan y para qué</summary>
      <div className="faq-body">
        <ul>
          <li><b>Qué guardamos:</b> tu correo, tu contraseña (cifrada; nadie puede verla, ni siquiera nosotros) y las apuestas que tú apuntas en «Mi seguimiento» (qué apuesta, cuánto pusiste y a qué cuota), con tus ajustes (dinero inicial, importes y qué se apunta solo). También los mensajes que nos escribes y hasta cuándo tienes acceso.</li>
          <li><b>Para qué:</b> solo para que puedas entrar, ver tus apuestas en cualquier dispositivo, contestarte y darte acceso. No enviamos publicidad, no vendemos ni compartimos tus datos y no los usamos para nada más.</li>
          <li><b>Dónde:</b> en Firebase, el servicio de cuentas y base de datos de Google, que actúa como proveedor. Solo tú puedes leer tus apuestas. Tu correo y tus mensajes los vemos también nosotros, para contestarte.</li>
          <li><b>Correos:</b> solo los necesarios para la cuenta: confirmar tu dirección y cambiar la contraseña.</li>
          <li><b>Cuánto tiempo:</b> mientras tengas la cuenta. Puedes borrarla con todos sus datos cuando quieras desde esta misma página.</li>
          <li><b>Sin cuenta</b> también puedes usar «Mi seguimiento»: entonces se guardan solo en tu navegador y no salen de él.</li>
        </ul>
      </div>
    </details>
  );
}

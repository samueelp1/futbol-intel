// Lo que ve quien no tiene acceso cuando la web es de pago: qué es, qué incluye y cómo conseguirlo.
import { useEffect, useState } from 'react';
import { PRECIO, recomprobar } from './acceso';
import { Chat } from './Chat';
import { leerAcceso, type Acceso } from './clientes';
import { useAccount } from './cloud';
import { Info } from './Info';

const INCLUYE = [
  ['La apuesta del día', 'una simple, la más probable que encontramos'],
  ['Combinadas de todo tipo', 'de cuota 2 a cuota 40, explicadas'],
  ['Todos los partidos', 'probabilidades, bajas, alineaciones y nuestra lectura'],
  ['Mi seguimiento', 'tus apuestas, tus aciertos y tu balance real'],
];

export function Portada({ comprobar }: { comprobar: () => Promise<unknown> }) {
  const acc = useAccount();
  const dentro = acc.status === 'in';
  const [antes, setAntes] = useState<Acceso | null>(null); // acceso caducado
  const [msg, setMsg] = useState('');
  const uid = dentro ? acc.uid : '';
  useEffect(() => { setAntes(null); if (uid) leerAcceso(uid).then(setAntes).catch(() => {}); }, [uid]);
  const mirar = async () => { setMsg('Comprobando…'); recomprobar(); await comprobar(); setMsg('Tu acceso todavía no está activado.'); };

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
          <p className="small muted">Precio especial por estar en fase beta. <b>Pagas una sola vez y tu acceso es para siempre</b>: no se te volverá a cobrar, tampoco cuando salga la versión final.</p>
          <ol className="plan-steps">
            <li className={dentro ? 'ok' : ''}>Crea tu cuenta</li>
            <li>Escríbenos desde aquí y te decimos cómo pagar</li>
            <li>Activamos tu cuenta y entras</li>
          </ol>
          {acc.status === 'loading' ? <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>
            : !dentro ? (
              <>
                <a className="btn-s primary big" href="#/cuenta">Crear mi cuenta</a>
                <p className="small muted">¿Ya tienes cuenta? <a href="#/cuenta">Entra</a>.</p>
              </>
            ) : (
              <>
                <button type="button" className="btn-s" onClick={mirar}>Ya he pagado: comprobar mi acceso</button>
                {msg && <p className="small muted" role="status">{msg}</p>}
              </>
            )}
        </div>
      </div>
      {dentro && (
        <div className="card chat-card">
          <h2>Escríbenos</h2>
          <p className="small muted">
            {antes?.hasta && <><b>Tu acceso terminó el {antes.hasta.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}.</b> Escríbenos para renovarlo. </>}
            Te contestamos aquí mismo y te avisamos por correo (mira también en spam). No escribas contraseñas ni datos de tu tarjeta.
          </p>
          <Chat uid={acc.uid} correo={acc.email} yo="cliente" sugerencia="Hola, quiero el acceso a EquisDos. ¿Cómo hago el pago?" />
        </div>
      )}
      <Info portada />
    </>
  );
}

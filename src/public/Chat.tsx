// Conversación entre un cliente y el administrador. Se usa en los dos lados: cambia quién escribe (`yo`).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { avisarCliente } from './cloud';
import { enviarMensaje, escucharMensajes, leerFicha, leerMensajes, MAX_TEXTO, type Mensaje, type Quien } from './clientes';

const cuando = (d: Date) => d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Chat({ uid, correo, yo, sugerencia, onEnviado }: { uid: string; correo: string; yo: Quien; sugerencia?: string; onEnviado?: () => void }) {
  const [list, setList] = useState<Mensaje[] | null>(null);
  const [texto, setTexto] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [aviso, setAviso] = useState('');
  const visto = useRef(-1);
  const enVivo = useRef(true);
  const caja = useRef<HTMLDivElement>(null);

  // Solo si no se puede escuchar en directo: se mira la ficha (una lectura) y solo se bajan los mensajes si hay alguno nuevo
  const mirar = useCallback(async () => {
    try {
      const u = (await leerFicha(uid))?.ultimo?.getTime() ?? 0;
      if (u !== visto.current) {
        setList(u ? await leerMensajes(uid) : []);
        visto.current = u;
      }
      setErr('');
    } catch {
      setErr('No se han podido cargar los mensajes. Comprueba la conexión.');
    }
  }, [uid]);
  useEffect(() => {
    visto.current = -1;
    let t = 0;
    const parar = escucharMensajes(uid, (m) => { setList(m); setErr(''); }, () => {
      enVivo.current = false;
      mirar();
      t = window.setInterval(() => { if (document.visibilityState === 'visible') mirar(); }, 10e3);
    });
    enVivo.current = true;
    return () => { parar(); clearInterval(t); };
  }, [uid, mirar]);
  useEffect(() => { if (caja.current) caja.current.scrollTop = caja.current.scrollHeight; }, [list]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !texto.trim()) return;
    setBusy(true);
    try {
      await enviarMensaje(uid, correo, texto, yo);
      setTexto('');
      if (yo === 'admin') {
        setAviso('Avisándole por correo…');
        avisarCliente(uid, 'RESPUESTA').then((ok) => setAviso(ok ? '✓ Le hemos avisado por correo.' : 'Mensaje enviado, pero el aviso por correo no ha salido.'));
      }
      if (!enVivo.current) await mirar();
      onEnviado?.();
    } catch {
      setErr('No se ha podido enviar. Vuelve a probar en un momento.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chat">
      <div className="chat-box" ref={caja} role="log" aria-label="Mensajes">
        {list === null && !err && <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando…</div>}
        {list?.length === 0 && <p className="small muted chat-empty">{yo === 'cliente' ? 'Todavía no hay mensajes. Escríbenos y te contestamos aquí mismo.' : 'Todavía no ha escrito nada.'}</p>}
        {list?.map((m) => (
          <div key={m.id} className={`msg ${m.de === yo ? 'mio' : 'suyo'}`}>
            {m.de !== yo && <b className="msg-who">{m.de === 'admin' ? 'EquisDos' : correo}</b>}
            <p>{m.texto}</p>
            <span className="msg-t">{cuando(m.fecha)}</span>
          </div>
        ))}
      </div>
      {err && <p className="mine-err" role="alert">{err}</p>}
      {aviso && <p className="small muted" role="status">{aviso}</p>}
      {sugerencia && list?.length === 0 && !texto && <button type="button" className="btn-s chat-sug" onClick={() => setTexto(sugerencia)}>Quiero el acceso</button>}
      <form onSubmit={enviar} className="chat-form">
        <textarea rows={2} maxLength={MAX_TEXTO} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe un mensaje…" aria-label="Mensaje" />
        <button type="submit" className="btn-s primary" disabled={busy || !texto.trim()}>{busy ? 'Enviando…' : 'Enviar'}</button>
      </form>
    </div>
  );
}

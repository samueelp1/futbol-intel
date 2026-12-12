// Web pública: Hoy · Partidos · Mi seguimiento · Información (y Administrador, solo con su clave). Lee public.json (ya calculado en GitHub) y se refresca sola.
import { useCallback, useEffect, useState } from 'react';
import { BrandLogo } from '../Brand';
import type { PublicData } from './data';
import { dataUrl } from './origen';
import { ago } from './format';
import { abrirDatos } from './acceso';
import { esAdmin, registrar, sinResponder } from './clientes';
import { Zona } from './Zona';
import { Account } from './Account';
import { useAdminOpen } from './AdminPage';
import { cloudEnabled, cloudPending, initCloud, useAccount } from './cloud';
import { Info, JuegoSeguro } from './Info';
import { MatchDetail, Matches } from './Matches';
import { autoTrack, syncMyBets } from './mine';
import { Portada } from './Portada';
import { Today } from './Today';
import { Tracking } from './Tracking';

type Route = { page: 'hoy' | 'partidos' | 'partido' | 'seguimiento' | 'informacion' | 'cuenta' | 'admin'; id?: string };
function parse(): Route {
  const [p, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (p === 'partido' && id) return { page: 'partido', id: decodeURIComponent(id) };
  if (p === 'resultados') return { page: 'seguimiento' }; // enlaces antiguos
  if (p === 'aprende') return { page: 'informacion' }; // enlaces antiguos
  if (p === 'partidos' || p === 'informacion' || p === 'seguimiento' || p === 'admin') return { page: p };
  if (p === 'cuenta' && cloudEnabled) return { page: p };
  return { page: 'hoy' };
}

const NAV: { page: Route['page']; label: string; icon: JSX.Element }[] = [
  { page: 'hoy', label: 'Hoy', icon: <svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6L3.3 9.2l6.1-.6z" /></svg> },
  { page: 'partidos', label: 'Partidos', icon: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7l4 3-1.5 4.5h-5L8 10z" /></svg> },
  { page: 'seguimiento', label: 'Mi seguimiento', icon: <svg viewBox="0 0 24 24"><path d="M4 19h16M7 16v-5M12 16V6M17 16v-8" /></svg> },
  { page: 'informacion', label: 'Información', icon: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.2" /></svg> },
];

const ADMIN_NAV: (typeof NAV)[number] = { page: 'admin', label: 'Admin', icon: <svg viewBox="0 0 24 24"><path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6z" /></svg> };

/** Botón de cuenta en la barra superior (solo si las cuentas están activadas). */
function AccountButton({ on }: { on: boolean }) {
  const a = useAccount();
  const inside = a.status === 'in';
  return (
    <a href="#/cuenta" className={`acct-btn${on ? ' on' : ''}${inside ? ' in' : ''}`} aria-label={inside ? `Mi cuenta (${a.email})` : 'Entrar o crear cuenta'} title={inside ? a.email : 'Entrar o crear cuenta'}>
      {inside ? <span className="acct-av">{(a.email[0] ?? '?').toUpperCase()}</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4" /></svg>}
      <span className="acct-lbl">{inside ? 'Mi cuenta' : 'Entrar'}</span>
    </a>
  );
}

export function PublicApp() {
  const [route, setRoute] = useState<Route>(parse);
  const [data, setData] = useState<PublicData | null>(null);
  const [cerrada, setCerrada] = useState(false); // web de pago y sin acceso
  const [error, setError] = useState(false);
  const [, tick] = useState(0);
  const acc = useAccount();
  const claveAdmin = useAdminOpen();
  const soyAdmin = esAdmin(acc);
  const admin = claveAdmin || soyAdmin;
  const [pendientes, setPendientes] = useState(0); // mensajes de clientes sin responder
  const base = cerrada ? NAV.filter((n) => n.page === 'informacion') : NAV;
  const nav = admin ? [...base, ADMIN_NAV] : base;
  const uid = acc.status === 'in' ? acc.uid : '';
  const correo = acc.status === 'in' ? acc.email : '';

  const load = useCallback(async () => {
    try {
      const r = await fetch(dataUrl('public.json'), { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const d = await abrirDatos(await r.json(), uid, soyAdmin);
      setCerrada(!d);
      setData(d);
      setError(false);
      if (!d) return;
      syncMyBets(d); // los resultados de «Mi seguimiento» se ponen solos
    } catch {
      setError(true);
    }
  }, [uid, soyAdmin]);

  useEffect(() => { initCloud(); }, []);
  useEffect(() => { if (uid && !soyAdmin) registrar(uid, correo).catch(() => {}); }, [uid, correo, soyAdmin]);
  useEffect(() => {
    if (!soyAdmin) { setPendientes(0); return; }
    const f = () => { if (document.visibilityState === 'visible') sinResponder().then(setPendientes).catch(() => {}); };
    f();
    const t = setInterval(f, 60e3);
    return () => clearInterval(t);
  }, [soyAdmin]);
  // Se vuelve a cargar al entrar o salir de la cuenta: el acceso puede haber cambiado
  useEffect(() => {
    load();
    const reload = setInterval(load, 5 * 60e3); // los datos cambian cada ~15 min
    const clock = setInterval(() => tick((x) => x + 1), 60e3);
    const onHash = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', onHash);
    return () => { clearInterval(reload); clearInterval(clock); window.removeEventListener('hashchange', onHash); };
  }, [load]);

  // Modo automático: después de traer los datos de la cuenta (para no volver a poner lo quitado en otro dispositivo)
  const pending = cloudPending(acc);
  useEffect(() => { if (data && !pending) autoTrack(data); }, [data, pending]);

  const active = route.page === 'partido' ? 'partidos' : route.page;
  return (
    <div className="site">
      <header className="top">
        <div className="top-in">
          <a className="logo" href="#/" aria-label="EquisDos, inicio">
            <BrandLogo height={27} />
            <span className="logo-txt"><b>EquisDos</b><small>Pronósticos de fútbol explicados</small></span>
          </a>
          <nav className="nav-top" aria-label="Secciones">
            {nav.map((n) => <a key={n.page} href={`#/${n.page === 'hoy' ? '' : n.page}`} className={active === n.page ? 'on' : ''}>{n.label}{n.page === 'admin' && pendientes > 0 && <i className="pend">{pendientes}</i>}</a>)}
          </nav>
          {cloudEnabled && <AccountButton on={route.page === 'cuenta'} />}
          <span className="age-badge" title="Solo para mayores de 18 años">+18</span>
        </div>
      </header>

      <main className="wrap">
        {!data && !error && !cerrada && <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando los partidos…</div>}
        {!data && error && !cerrada && <div className="empty"><span className="empty-ico">⚠️</span><div>No se han podido cargar los datos. Vuelve a intentarlo en unos minutos.<br /><button className="btn" onClick={load}>Reintentar</button></div></div>}
        {cerrada && (route.page === 'cuenta' ? <Account /> : route.page === 'admin' ? <Zona version={''} /> : <Portada comprobar={load} />)}
        {data && <>
          {route.page === 'hoy' && <Today data={data} />}
          {route.page === 'partidos' && <Matches data={data} />}
          {route.page === 'partido' && <MatchDetail data={data} id={route.id!} />}
          {route.page === 'seguimiento' && <Tracking data={data} />}
          {route.page === 'admin' && <Zona version={data.generatedAt} />}
          {route.page === 'informacion' && <Info pickHour={data.pickHour} />}
          {route.page === 'cuenta' && <Account />}
          <p className="updated">Datos actualizados {ago(data.generatedAt)} · se renuevan cada 15 minutos.</p>
        </>}
      </main>

      <footer className="foot">
        <div className="foot-in">
          <p><b>+18 · Juega con responsabilidad.</b> Esta web solo ofrece información y estadística: no es una casa de apuestas y no acepta apuestas. Ningún pronóstico es seguro. Si el juego deja de ser un entretenimiento, busca ayuda en <JuegoSeguro />.</p>
          <p className="muted">EquisDos está en fase beta. <a href="#/informacion">Cómo funciona la web y de dónde salen las cuotas</a>.</p>
        </div>
      </footer>

      <nav className="nav-bottom" aria-label="Secciones" style={{ gridTemplateColumns: `repeat(${nav.length}, 1fr)` }}>
        {nav.map((n) => (
          <a key={n.page} href={`#/${n.page === 'hoy' ? '' : n.page}`} className={active === n.page ? 'on' : ''}>
            {n.icon}<span>{n.page === 'seguimiento' ? 'Seguimiento' : n.label}</span>{n.page === 'admin' && pendientes > 0 && <i className="pend">{pendientes}</i>}
          </a>
        ))}
      </nav>
    </div>
  );
}

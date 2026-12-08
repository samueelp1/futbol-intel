// Web pública: Hoy · Partidos · Resultados · Aprende. Lee public.json (ya calculado en GitHub) y se refresca sola.
import { useCallback, useEffect, useState } from 'react';
import type { PublicData } from './data';
import { ago } from './format';
import { Account } from './Account';
import { cloudEnabled, initCloud, useAccount } from './cloud';
import { Learn } from './Learn';
import { MatchDetail, Matches } from './Matches';
import { syncMyBets } from './mine';
import { Results } from './Results';
import { Today } from './Today';

type Route = { page: 'hoy' | 'partidos' | 'partido' | 'resultados' | 'aprende' | 'cuenta'; id?: string };
function parse(): Route {
  const [p, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (p === 'partido' && id) return { page: 'partido', id: decodeURIComponent(id) };
  if (p === 'resultados') return { page: p, id: id === 'mias' ? 'mias' : undefined };
  if (p === 'partidos' || p === 'aprende') return { page: p };
  if (p === 'cuenta' && cloudEnabled) return { page: p };
  return { page: 'hoy' };
}

const NAV: { page: Route['page']; label: string; icon: JSX.Element }[] = [
  { page: 'hoy', label: 'Hoy', icon: <svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6L3.3 9.2l6.1-.6z" /></svg> },
  { page: 'partidos', label: 'Partidos', icon: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7l4 3-1.5 4.5h-5L8 10z" /></svg> },
  { page: 'resultados', label: 'Resultados', icon: <svg viewBox="0 0 24 24"><path d="M4 19h16M7 16v-5M12 16V6M17 16v-8" /></svg> },
  { page: 'aprende', label: 'Aprende', icon: <svg viewBox="0 0 24 24"><path d="M3 7l9-4 9 4-9 4zM7 9.5V15c0 1.5 2.5 3 5 3s5-1.5 5-3V9.5" /></svg> },
];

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
  const [error, setError] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`./public.json?v=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const d: PublicData = await r.json();
      setData(d);
      syncMyBets(d); // los resultados de «Mis apuestas» se ponen solos
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    initCloud();
    load();
    const reload = setInterval(load, 5 * 60e3); // los datos cambian cada ~15 min
    const clock = setInterval(() => tick((x) => x + 1), 60e3);
    const onHash = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', onHash);
    return () => { clearInterval(reload); clearInterval(clock); window.removeEventListener('hashchange', onHash); };
  }, [load]);

  const active = route.page === 'partido' ? 'partidos' : route.page;
  return (
    <div className="site">
      <header className="top">
        <div className="top-in">
          <a className="logo" href="#/" aria-label="Football Intel, inicio">
            <span className="logo-mark" aria-hidden="true">FI</span>
            <span className="logo-txt"><b>Football Intel</b><small>Pronósticos de fútbol explicados</small></span>
          </a>
          <nav className="nav-top" aria-label="Secciones">
            {NAV.map((n) => <a key={n.page} href={`#/${n.page === 'hoy' ? '' : n.page}`} className={active === n.page ? 'on' : ''}>{n.label}</a>)}
          </nav>
          {cloudEnabled && <AccountButton on={route.page === 'cuenta'} />}
          <span className="age-badge" title="Solo para mayores de 18 años">+18</span>
        </div>
      </header>

      <main className="wrap">
        {!data && !error && <div className="loading"><span className="spinner" aria-hidden="true" /> Cargando los partidos…</div>}
        {!data && error && <div className="empty"><span className="empty-ico">⚠️</span><div>No se han podido cargar los datos. Vuelve a intentarlo en unos minutos.<br /><button className="btn" onClick={load}>Reintentar</button></div></div>}
        {data && <>
          {route.page === 'hoy' && <Today data={data} />}
          {route.page === 'partidos' && <Matches data={data} />}
          {route.page === 'partido' && <MatchDetail data={data} id={route.id!} />}
          {route.page === 'resultados' && <Results data={data} mine={route.id === 'mias'} />}
          {route.page === 'aprende' && <Learn data={data} />}
          {route.page === 'cuenta' && <Account />}
          <p className="updated">Datos actualizados {ago(data.generatedAt)} · se renuevan cada 15 minutos.</p>
        </>}
      </main>

      <footer className="foot">
        <div className="foot-in">
          <p><b>+18 · Juega con responsabilidad.</b> Esta web solo ofrece información y estadística: no es una casa de apuestas, no acepta apuestas y no tiene relación comercial con ninguna. Ningún pronóstico es seguro. Si el juego deja de ser un entretenimiento, busca ayuda en <a href="https://www.jugarbien.es" target="_blank" rel="noreferrer">jugarbien.es</a>.</p>
          <p className="muted">Las cuotas son orientativas y pueden haber cambiado: compruébalas siempre antes de apostar.</p>
        </div>
      </footer>

      <nav className="nav-bottom" aria-label="Secciones">
        {NAV.map((n) => (
          <a key={n.page} href={`#/${n.page === 'hoy' ? '' : n.page}`} className={active === n.page ? 'on' : ''}>
            {n.icon}<span>{n.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

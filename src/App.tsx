import { useMemo, useState } from 'react';
import { BrandLogo } from './Brand';
import { Ago, Toasts } from './components/refresh';
import { BasketballIcon, FootballIcon } from './components/SportIcons';
import { NbaHome } from './tabs/NbaHome';
import { NBA_ENABLED } from './features';
import { SelectionModal } from './components/shared';
import { fmtDateTime } from './components/ui';
import { useApp, type CompFilter } from './state/store';
import { Combos } from './tabs/Combos';
import { Dashboard } from './tabs/Dashboard';
import { Injuries } from './tabs/Injuries';
import { Markets } from './tabs/Markets';
import { Matches } from './tabs/Matches';
import { Players } from './tabs/Players';
import { Sources } from './tabs/Sources';
import { Tactics } from './tabs/Tactics';
import { Tracking } from './tabs/Tracking';
import { ValueBets } from './tabs/ValueBets';
import { COMPETITIONS, COMPETITION_IDS } from './types';
import { READ_ONLY, AUTO_PAGE } from './env';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', ico: '◧' },
  { id: 'partidos', label: 'Partidos y equipos', ico: '⚽' },
  { id: 'jugadores', label: 'Jugadores', ico: '👤' },
  { id: 'lesiones', label: 'Lesiones y alineaciones', ico: '✚' },
  { id: 'tactica', label: 'Análisis táctico', ico: '♟' },
  { id: 'mercados', label: 'Mercados', ico: '％' },
  { id: 'combinadas', label: 'Combinadas', ico: '🔗' },
  { id: 'value', label: 'Value bets', ico: '★' },
  { id: 'seguimiento', label: 'Seguimiento', ico: '📈' },
  { id: 'fuentes', label: 'Fuentes y modelos', ico: 'ⓘ' },
];

function Search() {
  const { ds, nav } = useApp();
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    if (!ds || q.trim().length < 2) return [];
    const n = q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const teams = Object.values(ds.teams).filter((t) => norm(t.name).includes(n)).slice(0, 6).map((t) => ({ k: 't' + t.id, l: `🛡 ${t.name}`, go: () => { const fx = ds.fixtures.find((f) => f.homeId === t.id || f.awayId === t.id); nav(fx ? `partidos/${fx.id}` : `partidos?team=${t.id}`); } }));
    const players = ds.players.filter((p) => norm(p.name).includes(n)).slice(0, 8).map((p) => ({ k: 'p' + p.id, l: `👤 ${p.name} · ${ds.teams[p.teamId]?.short}`, go: () => nav(`jugadores?p=${p.id}`) }));
    return [...teams, ...players];
  }, [q, ds, nav]);
  return (
    <div className="search">
      <input placeholder="Buscar equipo o jugador…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar equipo o jugador" />
      {results.length > 0 && (
        <div className="search-results">
          {results.map((r) => <button key={r.k} onClick={() => { r.go(); setQ(''); }}>{r.l}</button>)}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const app = useApp();
  const { route, mode, setMode, comp, setComp, loading, loadingMsg, error, ds, refresh, refreshing, lastRefresh, status, autoRefresh, setAutoRefresh } = app;
  const tab = route.path[0] || 'dashboard';
  // Dos secciones grandes: Fútbol (todas las pestañas actuales) y NBA
  const sport: 'futbol' | 'nba' = NBA_ENABLED && tab === 'nba' ? 'nba' : 'futbol';
  const today = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <BrandLogo height={22} ball="var(--accent)" />
          <div><b>EquisDos</b><span>Análisis estadístico · v0.1</span></div>
        </div>
        {NBA_ENABLED && (
          <div className="sport-switch" role="tablist" aria-label="Deporte">
            <a href="#/dashboard" role="tab" aria-selected={sport === 'futbol'} className={sport === 'futbol' ? 'on' : ''}><FootballIcon /> Fútbol</a>
            <a href="#/nba" role="tab" aria-selected={sport === 'nba'} className={sport === 'nba' ? 'on' : ''}><BasketballIcon /> NBA</a>
          </div>
        )}
        <nav className="nav" style={{ display: sport === 'futbol' ? undefined : 'none' }}>
          {TABS.map((t) => (
            <a key={t.id} href={`#/${t.id}`} className={tab === t.id ? 'active' : ''}><span className="ico">{t.ico}</span>{t.label}</a>
          ))}
        </nav>
        <div className="side-foot tiny muted" style={{ padding: '16px 10px' }}>
          Herramienta de análisis: no garantiza resultados. Juega con responsabilidad (+18). Ayuda: <a href="https://www.juegoseguro.es" target="_blank" rel="noreferrer">juegoseguro.es</a>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div style={{ textTransform: 'capitalize' }} className="small"><b>{today}</b></div>
          {sport === 'futbol' && <>
          <select value={comp} onChange={(e) => setComp(e.target.value as CompFilter)} aria-label="Competición">
            <option value="ALL">Todas las competiciones</option>
            {COMPETITION_IDS.map((c) => <option key={c} value={c}>{COMPETITIONS[c].name}</option>)}
          </select>
          <Search />
          <div className="grow" />
          {mode === 'live' && !READ_ONLY && status?.scheduler.cloud && (
            <span className="badge b-blue" title="La actualización automática la hace GitHub cada 15 min (datos, cuotas, cartera diaria). Este servidor toma esos datos al abrirse con el acceso directo y no gasta créditos solo; «Actualizar» sigue funcionando a mano.">Auto en GitHub</span>
          )}
          {mode === 'live' && !READ_ONLY && !status?.scheduler.cloud && (
            <label className="switch" title={autoRefresh ? `Activada: alineaciones cada ${status?.scheduler.everyMin.lineups ?? 5} min antes de cada partido, datos cada ${status?.scheduler.everyMin.base ?? 30} min, cuotas según créditos. Funciona mientras el servidor esté encendido, aunque cierres esta pestaña.` : 'Desactivada: solo se actualiza al pulsar «Actualizar»'}>
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} aria-label="Actualización automática" />
              Auto
            </label>
          )}
          {READ_ONLY ? (
            <span className="badge b-blue" title="Copia publicada: no se conecta a las fuentes. Para actualizar, usa la app en tu ordenador.">Solo lectura</span>
          ) : (
            <button className="btn" onClick={() => refresh()} disabled={loading || !!refreshing} title="Vuelve a consultar todas las fuentes. Para ahorrar cuota, lo descargado hace muy poco se reutiliza (cuotas < 15 min, lesiones < 30 min).">
              {refreshing ? <><span className="spin-s" /> Actualizando…</> : '⟳ Actualizar'}
            </button>
          )}
          <span className="tiny muted" title={ds?.generatedAt ? `Datos generados: ${fmtDateTime(ds.generatedAt)}` : undefined}>
            {status?.running && !refreshing ? <><span className="spin-s" /> Actualización {status.running.trigger === 'automatica' || status.running.trigger === 'alineaciones' ? 'automática' : ''} en curso</> : <>Datos: <Ago iso={ds?.generatedAt ?? lastRefresh} /></>}
          </span>
          </>}
        </header>
        {refreshing && <div className="refresh-bar" aria-hidden="true" />}
        <main className="content">
          {sport === 'nba' ? <NbaHome /> : <>
          {READ_ONLY && ds?.mode === 'live' && (
            <div className="banner info" style={{ marginBottom: 14 }}>
              <span>🔒</span>
              <div className="small">{AUTO_PAGE
                ? <><b>Página automática</b> (solo lectura): se actualiza sola cada ~15 minutos en GitHub, también con el ordenador apagado. Última actualización: {fmtDateTime(ds.generatedAt)} (<Ago iso={ds.generatedAt} />). Recarga la página para ver los datos nuevos y comprueba las cuotas en Winamax antes de apostar.</>
                : <><b>Copia de solo lectura</b> con los datos de la última actualización del servidor ({fmtDateTime(ds.generatedAt)}, <Ago iso={ds.generatedAt} />). Las cuotas, lesiones y alineaciones pueden haber cambiado desde entonces: compruébalas antes de apostar. Para actualizar o registrar apuestas, usa la app en tu ordenador.</>}</div>
            </div>
          )}
          {ds?.mode === 'demo' && (
            <div className="banner demo" style={{ marginBottom: 14 }}>
              <span>⚠️</span>
              <div className="small"><b>DATOS FICTICIOS DE DEMOSTRACIÓN.</b> Equipos, jugadores, lesiones, árbitros y cuotas son inventados para probar la plataforma. No los uses para apostar. Para datos reales configura las claves de API (pestaña «Fuentes y modelos»).</div>
            </div>
          )}
          {error && <div className="banner err" style={{ marginBottom: 14 }}><span>⛔</span><div className="small"><b>No se pudieron cargar los datos.</b> {error}</div></div>}
          {loading ? (
            <div className="card row" style={{ gap: 14 }}><div className="spinner" /><div>{loadingMsg}</div></div>
          ) : !ds ? (
            <div className="card">Sin datos cargados. Prueba el modo demo o revisa la configuración en «Fuentes y modelos».</div>
          ) : (
            <>
              {tab === 'dashboard' && <Dashboard />}
              {tab === 'partidos' && <Matches />}
              {tab === 'jugadores' && <Players />}
              {tab === 'lesiones' && <Injuries />}
              {tab === 'tactica' && <Tactics />}
              {tab === 'mercados' && <Markets />}
              {tab === 'combinadas' && <Combos />}
              {tab === 'value' && <ValueBets />}
              {tab === 'seguimiento' && <Tracking />}
              {tab === 'fuentes' && <Sources />}
            </>
          )}
          {!loading && !ds && tab === 'fuentes' && <Sources />}
          </>}
        </main>
      </div>
      <SelectionModal />
      <Toasts />
    </div>
  );
}

// Estado global: dataset (demo o en vivo), análisis, filtros, histórico, actualización y navegación por hash.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getChanges, getSnapshot, getStatus, historyApi, postLineup, postProps, postRefresh, setScheduler, type ApiStatus, type HistoryApi } from '../api/client';
import { buildDemoDataset, buildDemoHistory } from '../data/demo';
import { READ_ONLY } from '../env';
import { analyze, BOOK_BEST, BOOK_REFERENCE, bookFor, bookmakersIn, type Analysis, type EvaluatedSelection } from '../lib/evaluate';
import type { BetResult, ChangeEvent, CompetitionId, Dataset, Fixture, HistoryEntry, RefreshReport, RefreshSource } from '../types';

export { legFromSelection, phaseOf } from '../lib/historyUtil';

export type CompFilter = CompetitionId | 'ALL';

interface Route { path: string[]; query: URLSearchParams }
const parseTo = (to: string): Route => {
  const h = to.replace(/^#?\/?/, '');
  const [p, q] = h.split('?');
  return { path: p ? p.split('/') : ['dashboard'], query: new URLSearchParams(q ?? '') };
};
const parseHash = (): Route => parseTo(window.location.hash);

export interface RefreshOpts {
  sources?: RefreshSource[];
  fixtureId?: string;
  label?: string;
}

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'auto';
  title: string;
  report?: RefreshReport;
  message?: string;
}

interface Ctx {
  mode: 'demo' | 'live';
  setMode: (m: 'demo' | 'live') => void;
  ds: Dataset | null;
  analysis: Analysis | null;
  loading: boolean;
  loadingMsg: string;
  error?: string;
  status: ApiStatus | null;
  serverOnline: boolean;
  /** Actualización manual en segundo plano (la pantalla sigue mostrando los datos actuales). */
  refresh: (opts?: RefreshOpts) => Promise<void>;
  refreshing: string | null;
  lastRefresh?: string;
  autoRefresh: boolean;
  setAutoRefresh: (on: boolean) => Promise<void>;
  changes: ChangeEvent[];
  toasts: Toast[];
  dismissToast: (id: number) => void;
  comp: CompFilter;
  setComp: (c: CompFilter) => void;
  fixtures: Fixture[];
  selectionsFiltered: EvaluatedSelection[];
  history: HistoryEntry[];
  historyBackend: HistoryApi['backend'] | '…';
  addHistory: (e: HistoryEntry[]) => Promise<number>;
  settle: (id: string, r: Exclude<BetResult, 'pendiente'>, closing?: number) => Promise<void>;
  loadDemoHistory: () => Promise<void>;
  clearDemoHistory: () => Promise<void>;
  selected: EvaluatedSelection | null;
  openSelection: (s: EvaluatedSelection | null) => void;
  route: Route;
  nav: (to: string) => void;
  teamName: (id: string) => string;
  /** Casa con la que se calcula el valor (BOOK_BEST, BOOK_REFERENCE o el nombre de una casa) */
  bookmaker: string;
  setBookmaker: (b: string) => void;
  bookmakers: { name: string; fixtures: number }[];
  /** Guarda un XI introducido a mano (vacío = borrar) y recalcula */
  saveLineup: (fixtureId: string, side: 'home' | 'away', starters: string[], formation?: string) => Promise<void>;
  /** Carga las cuotas de jugadores de esos partidos; devuelve partidos cargados y avisos */
  loadProps: (fixtureIds: string[]) => Promise<{ loaded: number; skipped: string[] }>;
}

const C = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(C);
  if (!c) throw new Error('Sin contexto');
  return c;
};

const POLL_MS = 30e3;
const TRIGGER_TITLE: Record<RefreshReport['trigger'], string> = {
  inicio: 'Datos cargados', manual: 'Datos actualizados (otra pestaña)', automatica: 'Actualización automática', previa: 'Revisión previa', alineaciones: 'Alineaciones revisadas',
};
let toastSeq = 0;

export function AppProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<'demo' | 'live'>('demo');
  const [ds, setDs] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMsg, setLoadingMsg] = useState('Comprobando fuentes…');
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [serverOnline, setServerOnline] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<string>();
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [changes, setChanges] = useState<ChangeEvent[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [comp, setCompState] = useState<CompFilter>(() => {
    try { return (localStorage.getItem('fbi.comp') as CompFilter) || 'ALL'; } catch { return 'ALL'; }
  });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const hapi = useRef<HistoryApi | null>(null);
  const [historyBackend, setHB] = useState<Ctx['historyBackend']>('…');
  const [selected, setSelected] = useState<EvaluatedSelection | null>(null);
  // En la copia publicada la ruta vive en memoria (el visor de Artifacts solo admite #nombres simples)
  const [route, setRoute] = useState<Route>(() => (READ_ONLY ? parseTo('dashboard') : parseHash()));
  const dsRef = useRef<Dataset | null>(null);
  dsRef.current = ds;
  const busy = useRef(false);

  const nav = useCallback((to: string) => {
    if (READ_ONLY) setRoute(parseTo(to));
    else window.location.hash = '/' + to.replace(/^\/?#?\/?/, '');
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    if (READ_ONLY) {
      // Los enlaces internos (#/…) se resuelven sin tocar la dirección
      const onClick = (e: MouseEvent) => {
        const a = (e.target as HTMLElement | null)?.closest?.('a[href^="#/"]') as HTMLAnchorElement | null;
        if (!a) return;
        e.preventDefault();
        nav(a.getAttribute('href') ?? '');
      };
      document.addEventListener('click', onClick);
      return () => document.removeEventListener('click', onClick);
    }
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [nav]);
  const setComp = (c: CompFilter) => { setCompState(c); try { localStorage.setItem('fbi.comp', c); } catch { /* */ } };

  const pushToast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastSeq;
    setToasts((cur) => [...cur.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== id)), t.kind === 'error' ? 15000 : 12000);
  }, []);
  const dismissToast = (id: number) => setToasts((cur) => cur.filter((x) => x.id !== id));

  const reloadHistory = useCallback(async () => { if (hapi.current) setHistory(await hapi.current.list()); }, []);
  const reloadChanges = useCallback(async () => { try { setChanges(await getChanges()); } catch { /* servidor apagado */ } }, []);

  /** Carga inicial de un modo (pantalla de carga solo si aún no hay datos). */
  const load = useCallback(async (m: 'demo' | 'live') => {
    setLoading(true);
    setError(undefined);
    try {
      if (m === 'demo') {
        setLoadingMsg('Generando datos ficticios de demostración…');
        await new Promise((r) => setTimeout(r, 30));
        setDs(buildDemoDataset(new Date()));
      } else {
        setLoadingMsg('Cargando los últimos datos del servidor… (si es la primera vez, la descarga puede tardar 1-2 min por los límites de las APIs gratuitas)');
        setDs(await getSnapshot());
        reloadChanges();
      }
      setLastRefresh(new Date().toISOString());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
      getStatus().then(setStatus).catch(() => undefined);
    }
  }, [reloadChanges]);

  // Arranque: estado del servidor → modo
  useEffect(() => {
    (async () => {
      let st: ApiStatus | null = null;
      try { st = await getStatus(); setStatus(st); setServerOnline(true); } catch { setServerOnline(false); }
      hapi.current = await historyApi();
      setHB(hapi.current.backend);
      setHistory(await hapi.current.list());
      // Siempre datos reales: la demo ficticia ya no se ofrece (si no hay datos, se muestra el error, sin inventar nada)
      void st;
      try { localStorage.removeItem('fbi.mode'); } catch { /* */ }
      setModeState('live');
      await load('live');
    })();
  }, [load]);

  const setMode = (m: 'demo' | 'live') => {
    setModeState(m);
    try { localStorage.setItem('fbi.mode', m); } catch { /* */ }
    load(m);
  };

  const refresh = useCallback(async (opts: RefreshOpts = {}) => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(opts.label ?? 'Actualizando todas las fuentes…');
    try {
      if (mode === 'demo') {
        await new Promise((r) => setTimeout(r, 200));
        setDs(buildDemoDataset(new Date()));
        pushToast({ kind: 'ok', title: 'Datos ficticios regenerados', message: 'En modo demo no se consulta ninguna fuente real.' });
      } else {
        const next = await postRefresh(opts.sources, opts.fixtureId);
        setDs(next);
        setError(undefined);
        pushToast({ kind: 'ok', title: opts.fixtureId ? 'Partido revisado' : 'Datos actualizados', report: next.refresh });
        await Promise.all([reloadHistory(), reloadChanges()]);
      }
      setLastRefresh(new Date().toISOString());
    } catch (e) {
      pushToast({ kind: 'error', title: 'No se pudo actualizar', message: (e as Error).message });
    } finally {
      busy.current = false;
      setRefreshing(null);
      getStatus().then(setStatus).catch(() => undefined);
    }
  }, [mode, pushToast, reloadHistory, reloadChanges]);

  // Sondeo: si el servidor tiene una versión más nueva (actualización automática), se carga sin recargar la página
  useEffect(() => {
    if (mode !== 'live') return;
    const t = setInterval(async () => {
      try {
        const st = await getStatus();
        setStatus(st);
        setServerOnline(true);
        const cur = dsRef.current;
        if (!busy.current && cur?.mode === 'live' && st.version > (cur.version ?? 0)) {
          const next = await getSnapshot();
          setDs(next);
          setLastRefresh(new Date().toISOString());
          const imp = next.refresh?.changes.filter((c) => c.severity === 'importante').length ?? 0;
          if (next.refresh && (next.refresh.changes.length || next.refresh.recorded || next.refresh.settled))
            pushToast({ kind: 'auto', title: `${TRIGGER_TITLE[next.refresh.trigger]}${imp ? ` · ${imp} cambio(s) importante(s)` : ''}`, report: next.refresh });
          await Promise.all([reloadHistory(), reloadChanges()]);
        }
      } catch {
        setServerOnline(false);
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [mode, pushToast, reloadHistory, reloadChanges]);

  const saveLineup = async (fixtureId: string, side: 'home' | 'away', starters: string[], formation?: string) => {
    if (busy.current) throw new Error('Hay una actualización en curso: espera unos segundos.');
    busy.current = true;
    setRefreshing(starters.length ? 'Recalculando con el XI introducido…' : 'Quitando el XI manual…');
    try {
      const next = await postLineup(fixtureId, side, starters, formation);
      if (next && (next as Dataset).fixtures) setDs(next as Dataset);
      pushToast({ kind: 'ok', title: starters.length ? 'XI guardado y probabilidades recalculadas' : 'XI manual eliminado', report: (next as Dataset)?.refresh });
      await Promise.all([reloadHistory(), reloadChanges()]);
    } finally {
      busy.current = false;
      setRefreshing(null);
    }
  };

  const loadProps = async (fixtureIds: string[]) => {
    if (busy.current) throw new Error('Hay una actualización en curso: espera unos segundos.');
    busy.current = true;
    setRefreshing('Descargando cuotas de jugadores…');
    try {
      const r = await postProps(fixtureIds);
      if (r.ds?.fixtures) setDs(r.ds);
      await Promise.all([reloadHistory(), reloadChanges()]);
      return { loaded: r.loaded, skipped: r.skipped };
    } finally {
      busy.current = false;
      setRefreshing(null);
    }
  };

  const setAutoRefresh = async (on: boolean) => {
    try {
      await setScheduler(on);
      setStatus(await getStatus());
    } catch (e) {
      pushToast({ kind: 'error', title: 'No se pudo cambiar la actualización automática', message: (e as Error).message });
    }
  };

  const [bookmaker, setBookmakerState] = useState<string>(() => { try { return localStorage.getItem('fbi.book') || BOOK_BEST; } catch { return BOOK_BEST; } });
  const setBookmaker = (b: string) => { setBookmakerState(b); try { localStorage.setItem('fbi.book', b); } catch { /* */ } };
  const bookmakers = useMemo(() => (ds ? bookmakersIn(ds) : []), [ds]);
  // Sin selección de casa: las cuotas son las de Winamax (la probabilidad justa sigue saliendo de la casa de menor
  // margen). En el modo demo, sin Winamax, se usa la de referencia.
  const bookUsed = ds ? bookFor(ds) : BOOK_REFERENCE;
  void bookmaker;
  const analysis = useMemo(() => (ds ? analyze(ds, bookUsed) : null), [ds, bookUsed]);

  const addHistory = async (e: HistoryEntry[]) => {
    if (!hapi.current) return 0;
    const n = await hapi.current.add(e);
    await reloadHistory();
    return n;
  };
  const settle = async (id: string, r: Exclude<BetResult, 'pendiente'>, closing?: number) => {
    await hapi.current?.settle(id, r, closing, 'manual');
    await reloadHistory();
  };
  const loadDemoHistory = async () => { await addHistory(buildDemoHistory(new Date())); };
  const clearDemoHistory = async () => { await hapi.current?.clearDemo(); await reloadHistory(); };

  const fixtures = useMemo(
    () => (ds ? ds.fixtures.filter((f) => comp === 'ALL' || f.competition === comp).sort((a, b) => a.kickoff.localeCompare(b.kickoff)) : []),
    [ds, comp],
  );
  const selectionsFiltered = useMemo(
    () => (analysis ? analysis.selections.filter((s) => comp === 'ALL' || s.competition === comp) : []),
    [analysis, comp],
  );
  const teamName = useCallback((id: string) => ds?.teams[id]?.name ?? id, [ds]);

  const value: Ctx = {
    mode, setMode, ds, analysis, loading, loadingMsg, error, status, serverOnline, refresh, refreshing, lastRefresh,
    autoRefresh: !!status?.scheduler?.enabled, setAutoRefresh, changes: mode === 'live' ? changes : [], toasts, dismissToast,
    comp, setComp, fixtures, selectionsFiltered, history, historyBackend, addHistory, settle, loadDemoHistory, clearDemoHistory,
    selected, openSelection: setSelected, route, nav, teamName, bookmaker: bookUsed, setBookmaker, bookmakers, saveLineup, loadProps,
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}

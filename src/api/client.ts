// Cliente del backend. El navegador nunca habla directamente con proveedores externos ni ve claves.
import { AUTO_PAGE, READ_ONLY, READ_ONLY_MSG } from '../env';
import type { BetResult, ChangeEvent, CompetitionId, Dataset, HistoryEntry, NbaDataset, RefreshSource, RefreshTrigger } from '../types';

export interface ProviderStatus {
  id: string;
  name: string;
  configured: boolean;
  env: string;
  covers: string;
  docs: string;
  limits: string;
}
export interface RunLog {
  at: string;
  trigger: RefreshTrigger;
  forced: RefreshSource[];
  durationMs: number;
  requests: Record<string, number>;
  errors: number;
  changes: number;
  recorded: number;
  settled: number;
  ok: boolean;
  error?: string;
}
export interface SchedulerStatus {
  enabled: boolean;
  /** En el ordenador con la app ya en GitHub: la actualización automática la hace GitHub, aquí solo a mano. */
  cloud?: boolean;
  lastTick?: string;
  lastAction?: string;
  lastError?: string;
  everyMin: { base: number; lineups: number; lineupWindow: number };
  watchingLineups: { fixtureId: string; label: string; kickoff: string }[];
  oddsBudget: { remaining?: number; reserve: number; daysLeft: number; costPerComp: number };
  oddsDueNow: CompetitionId[];
  apiFootball: { remaining?: number; limit?: number; reserve: number };
}
export interface ApiStatus {
  serverTime: string;
  liveAvailable: boolean;
  version: number;
  latestAt?: string;
  running: { trigger: RefreshTrigger; startedAt: string } | null;
  providers: ProviderStatus[];
  quotas: {
    footballData: { availableMinute?: number; at?: string };
    apiFootball: { remaining?: number; limit?: number; at?: string };
    odds: { remaining?: number; used?: number; at?: string };
    oddsAgesMin: Partial<Record<CompetitionId, number>>;
  };
  scheduler: SchedulerStatus;
  runs: RunLog[];
  fetchLog: { source: string; url: string; at: string; ok: boolean; status?: number; cached: boolean; error?: string }[];
}

async function j<T>(url: string, init?: RequestInit): Promise<T> {
  // Página publicada: los datos cambian cada ~15 min, se evita la copia en caché del navegador/CDN
  if (AUTO_PAGE && url.startsWith('./')) url += `?v=${Math.floor(Date.now() / 60e3)}`;
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
  return body as T;
}

// En la copia de solo lectura los datos son archivos publicados junto a la página (rutas relativas)
const readOnlyFail = async (): Promise<never> => { throw new Error(READ_ONLY_MSG); };

export const getStatus = () => (READ_ONLY ? j<ApiStatus>('./status.json') : j<ApiStatus>('/api/status'));
/** Última instantánea guardada en el servidor (no gasta peticiones a las APIs salvo la primera vez). */
export const getSnapshot = () => (READ_ONLY ? j<Dataset>('./snapshot.json') : j<Dataset>('/api/snapshot'));
/** Actualización manual: fuentes a forzar (todas por defecto) y, opcionalmente, un partido concreto. */
export const postRefresh = (sources?: RefreshSource[], fixtureId?: string) =>
  READ_ONLY ? readOnlyFail() : j<Dataset>('/api/refresh', { method: 'POST', body: JSON.stringify({ sources, fixtureId }) });
export const getChanges = async (fixtureId?: string, limit = 100) => {
  if (READ_ONLY) return (await j<ChangeEvent[]>('./changes.json')).filter((c) => !fixtureId || c.fixtureId === fixtureId).slice(0, limit);
  return j<ChangeEvent[]>(`/api/changes?limit=${limit}${fixtureId ? `&fixture=${encodeURIComponent(fixtureId)}` : ''}`);
};
/** Guarda (o borra, con starters vacío) un XI introducido a mano; el servidor recalcula y devuelve la instantánea. */
export const postLineup = (fixtureId: string, side: 'home' | 'away', starters: string[], formation?: string) =>
  READ_ONLY ? readOnlyFail() : j<Dataset>('/api/lineup', { method: 'POST', body: JSON.stringify({ fixtureId, side, starters, formation }) });
/** Cuotas de jugadores bajo demanda (gasta créditos de The Odds API). */
export const postProps = (fixtureIds: string[]) =>
  READ_ONLY ? readOnlyFail() : j<{ ds: Dataset; loaded: number; skipped: string[] }>('/api/props', { method: 'POST', body: JSON.stringify({ fixtureIds }) });
export const setScheduler = (enabled: boolean) => (READ_ONLY ? readOnlyFail() : j<{ enabled: boolean }>('/api/scheduler', { method: 'POST', body: JSON.stringify({ enabled }) }));

// ---------- Histórico: servidor con respaldo en localStorage ----------
const LS = 'fbi.history.v1';
const lsRead = (): HistoryEntry[] => {
  try { return JSON.parse(localStorage.getItem(LS) || '[]') as HistoryEntry[]; } catch { return []; }
};
const lsWrite = (h: HistoryEntry[]) => { try { localStorage.setItem(LS, JSON.stringify(h)); } catch { /* sin almacenamiento */ } };

export interface HistoryApi {
  backend: 'servidor' | 'navegador';
  list(): Promise<HistoryEntry[]>;
  add(entries: HistoryEntry[]): Promise<number>;
  settle(id: string, result: Exclude<BetResult, 'pendiente'>, closingOdds: number | undefined, by: 'auto' | 'manual'): Promise<void>;
  clearDemo(): Promise<number>;
}

export async function historyApi(): Promise<HistoryApi> {
  if (READ_ONLY) {
    // Histórico real exportado (solo lectura) + entradas ficticias de demo guardadas en este navegador
    const real = await j<HistoryEntry[]>('./history.json').catch(() => [] as HistoryEntry[]);
    return {
      backend: 'navegador',
      list: async () => [...real, ...lsRead().filter((e) => e.demo)],
      add: async (entries) => {
        if (entries.some((e) => !e.demo)) throw new Error(READ_ONLY_MSG);
        const h = lsRead();
        const keys = new Set(h.map((e) => e.key));
        const fresh = entries.filter((e) => !keys.has(e.key));
        lsWrite([...h, ...fresh]);
        return fresh.length;
      },
      settle: readOnlyFail,
      clearDemo: async () => { const n = lsRead().filter((e) => e.demo).length; lsWrite(lsRead().filter((e) => !e.demo)); return n; },
    };
  }
  try {
    await j<HistoryEntry[]>('/api/history');
    return {
      backend: 'servidor',
      list: () => j<HistoryEntry[]>('/api/history'),
      add: async (entries) => (await j<{ added: number }>('/api/history', { method: 'POST', body: JSON.stringify({ entries }) })).added,
      settle: async (id, result, closingOdds, by) => { await j(`/api/history/${encodeURIComponent(id)}/settle`, { method: 'POST', body: JSON.stringify({ result, closingOdds, settledBy: by }) }); },
      clearDemo: async () => (await j<{ removed: number }>('/api/history/demo', { method: 'DELETE' })).removed,
    };
  } catch {
    // Sin servidor: el histórico se guarda solo en este navegador
    return {
      backend: 'navegador',
      list: async () => lsRead(),
      add: async (entries) => {
        const h = lsRead();
        const keys = new Set(h.map((e) => e.key));
        const fresh = entries.filter((e) => !keys.has(e.key)).map((e) => (e.demo ? e : { ...e, result: 'pendiente' as const }));
        lsWrite([...h, ...fresh]);
        return fresh.length;
      },
      settle: async (id, result, closingOdds, by) => {
        const h = lsRead();
        const e = h.find((x) => x.id === id);
        if (!e || e.result !== 'pendiente') throw new Error('Ya liquidada o inexistente');
        Object.assign(e, { result, closingOdds, settledAt: new Date().toISOString(), settledBy: by });
        lsWrite(h);
      },
      clearDemo: async () => {
        const h = lsRead();
        const kept = h.filter((e) => !e.demo);
        lsWrite(kept);
        return h.length - kept.length;
      },
    };
  }
}

// ---------- Enfrentamientos directos ----------
export interface H2HMatch { date: string; competition: string; home: string; away: string; hg: number; ag: number; htHg?: number; htAg?: number }
export const getH2H = (fixtureId: string) =>
  READ_ONLY ? readOnlyFail() : j<{ matches: H2HMatch[]; fetchedAt: string; source: string }>(`/api/h2h/${encodeURIComponent(fixtureId)}`);

// ---------- NBA ----------
export const getNbaData = () => (READ_ONLY ? j<NbaDataset>('./nba.json') : j<NbaDataset>('/api/nba'));
export const postNbaRefresh = () => (READ_ONLY ? readOnlyFail() : j<NbaDataset>('/api/nba/refresh', { method: 'POST' }));
/** Carga las cuotas de jugadores de unos partidos (gasta créditos de The Odds API). */
export const postNbaProps = (gameIds: string[]) =>
  READ_ONLY ? readOnlyFail() : j<{ ds: NbaDataset; loaded: number; skipped: string[] }>('/api/nba/props', { method: 'POST', body: JSON.stringify({ gameIds }) });

// Servidor Express: proxy de APIs (las claves solo viven aquí, en .env), actualización manual y automática,
// detección de cambios e histórico persistente inmutable.
import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPETITION_IDS, REFRESH_SOURCES, type HistoryEntry, type RefreshSource } from '../src/types';
import { appendHistory, clearDemoHistory, loadHistory, settleHistory, SettleError } from './history';
import { afQuota } from './providers/apiFootball';
import { fdHead2Head, fdQuota } from './providers/footballData';
import { oddsCacheAgeMin, oddsQuota } from './providers/oddsApi';
import { cloudMode, getSettings, oddsDue, schedulerStatus, setAutoRefresh, startScheduler } from './scheduler';
import type { Keys } from './snapshot';
import { currentRun, getChanges, getLatest, getRuns, getVersion, loadFootballProps, runRefresh } from './state';
import { fetchLog, readJsonFile, writeJsonFile } from './util';
import type { ManualLineups } from './snapshot';
import { getNba, loadNbaProps, nbaTick, refreshNba, type NbaKeys } from './nba';
import { NBA_ENABLED } from '../src/features';
import { oddsBudget } from './scheduler';
import { buildStatus } from './status';
import { readKeys } from './keys';

const here = path.dirname(fileURLToPath(import.meta.url));
// .env junto a package.json, sea cual sea la carpeta desde la que se arranque. Los valores del .env mandan
// sobre variables vacías heredadas del entorno.
const envFile = path.join(here, '..', '.env');
const envLoad = dotenv.config({ path: envFile, override: true });
console.log(envLoad.error ? `Sin archivo .env en ${envFile} (modo demo)` : `Claves cargadas desde ${envFile}`);
const app = express();
app.use(express.json({ limit: '2mb' }));

const keys = readKeys;
const noLive = { error: 'Modo en vivo no configurado: añade FOOTBALL_DATA_KEY en .env (ver README).' };

// ---------- Estado: fuentes, cuotas de uso, programador y bitácora ----------
app.get('/api/status', (_req, res) => res.json(buildStatus(keys())));

// ---------- Instantánea: se sirve la última guardada; solo se construye si no hay ninguna ----------
app.get('/api/snapshot', async (_req, res) => {
  const k = keys();
  if (!k.footballData) return res.status(503).json(noLive);
  try {
    const ds = getLatest();
    if (ds && ds.mode === 'live') return res.json(ds);
    // Primera carga: se descargan las cuotas que nunca se han pedido (las demás, de la caché)
    const neverFetched = k.odds ? COMPETITION_IDS.filter((c) => oddsCacheAgeMin(c, k.odds!, k.oddsRegions) === undefined) : [];
    res.json(await runRefresh(k, 'inicio', { force: [], oddsRefresh: neverFetched }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/**
 * Actualización manual.
 *  body.sources: fuentes a forzar (por defecto todas). body.fixtureId: revisión de un partido concreto
 *  (las cuotas se renuevan solo para su competición y la alineación se consulta aunque falten hasta 3 h).
 */
app.post('/api/refresh', async (req, res) => {
  const k = keys();
  if (!k.footballData) return res.status(503).json(noLive);
  const asked = (Array.isArray(req.body?.sources) ? req.body.sources : REFRESH_SOURCES).filter((s: string): s is RefreshSource => (REFRESH_SOURCES as string[]).includes(s));
  const fixtureId = typeof req.body?.fixtureId === 'string' ? req.body.fixtureId : undefined;
  const fx = fixtureId ? getLatest()?.fixtures.find((f) => f.id === fixtureId) : undefined;
  const trigger = fixtureId ? (asked.includes('alineaciones') && asked.length === 1 ? 'alineaciones' : 'previa') : 'manual';
  try {
    const ds = await runRefresh(k, trigger, {
      force: asked,
      oddsRefresh: !asked.includes('cuotas') ? [] : fx ? [fx.competition] : 'todas',
      lineupFixtureId: fixtureId,
    });
    res.json(ds);
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

// Alineación introducida a mano: { fixtureId, side: 'home'|'away', starters: string[], formation? } · starters vacío = borrar
app.post('/api/lineup', async (req, res) => {
  const { fixtureId, side, starters, formation } = req.body ?? {};
  if (typeof fixtureId !== 'string' || !['home', 'away'].includes(side) || !Array.isArray(starters)) return res.status(400).json({ error: 'Datos no válidos' });
  const names = starters.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 11);
  if (names.length && names.length < 11) return res.status(400).json({ error: `Un XI tiene 11 jugadores (has puesto ${names.length}).` });
  const all = readJsonFile<ManualLineups>('manualLineups.json', {});
  const cur = (all[fixtureId] ??= {});
  if (names.length) cur[side as 'home' | 'away'] = { starters: names, formation: typeof formation === 'string' && formation.trim() ? formation.trim() : undefined, at: new Date().toISOString() };
  else delete cur[side as 'home' | 'away'];
  writeJsonFile('manualLineups.json', all);
  const k = keys();
  if (!k.footballData) return res.json({ ok: true });
  try {
    // Recalcula con el XI nuevo (sin forzar ninguna fuente: no gasta peticiones)
    res.json(await runRefresh(k, 'alineaciones', { force: [], oddsRefresh: [] }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

// Cuotas de jugadores de fútbol bajo demanda: { fixtureIds: string[] } (gasta créditos de The Odds API)
app.post('/api/props', async (req, res) => {
  const k = keys();
  const ids = Array.isArray(req.body?.fixtureIds) ? (req.body.fixtureIds as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 12) : [];
  if (!ids.length) return res.status(400).json({ error: 'Indica los partidos (fixtureIds).' });
  try {
    res.json(await loadFootballProps(k, ids));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

// ---------- NBA ----------
// Con la NBA apagada (src/features.ts) no responde nada ni gasta créditos
app.use('/api/nba', (_req, res, next) => (NBA_ENABLED ? next() : res.status(404).json({ error: 'La sección NBA está desactivada.' })));
const nbaKeys = (): NbaKeys => ({ bdl: process.env.BALLDONTLIE_KEY?.trim() || undefined, odds: keys().odds, oddsRegions: keys().oddsRegions });
app.get('/api/nba', async (_req, res) => {
  const k = nbaKeys();
  if (!k.bdl) return res.status(503).json({ error: 'Falta BALLDONTLIE_KEY en .env (clave gratuita de balldontlie).' });
  try {
    const ds = getNba();
    res.json(ds ?? (await refreshNba(k, { force: false, odds: 'cache' })));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
app.post('/api/nba/refresh', async (_req, res) => {
  const k = nbaKeys();
  if (!k.bdl) return res.status(503).json({ error: 'Falta BALLDONTLIE_KEY en .env' });
  try {
    // Manual: datos y cuotas (las cuotas se reutilizan si tienen menos de 15 min)
    res.json(await refreshNba(k, { force: true, odds: 'refresh' }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
app.post('/api/nba/props', async (req, res) => {
  const k = nbaKeys();
  const ids = Array.isArray(req.body?.gameIds) ? (req.body.gameIds as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 15) : [];
  if (!ids.length) return res.status(400).json({ error: 'Indica los partidos (gameIds).' });
  try {
    res.json(await loadNbaProps(k, ids));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

// Últimos 5 enfrentamientos directos de un partido (se piden al abrirlo; caché 24 h)
app.get('/api/h2h/:fixtureId', async (req, res) => {
  const k = keys();
  if (!k.footballData) return res.status(503).json(noLive);
  const m = /^FD-(\d+)$/.exec(req.params.fixtureId);
  if (!m) return res.status(400).json({ error: 'No disponible para este partido (no está en football-data.org, p. ej. la Copa del Rey).' });
  try {
    const r = await fdHead2Head(Number(m[1]), k.footballData, 5);
    const matches = r.data.matches
      .filter((x) => x.status === 'FINISHED' && x.score.fullTime.home !== null)
      .sort((a, b) => b.utcDate.localeCompare(a.utcDate))
      .slice(0, 5)
      .map((x) => ({ date: x.utcDate, competition: x.competition?.name ?? '', home: x.homeTeam.name, away: x.awayTeam.name, hg: x.score.fullTime.home as number, ag: x.score.fullTime.away as number, htHg: x.score.halfTime.home ?? undefined, htAg: x.score.halfTime.away ?? undefined }));
    res.json({ matches, fetchedAt: r.fetchedAt, source: 'football-data.org' });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

app.get('/api/changes', (req, res) => {
  const fid = typeof req.query.fixture === 'string' ? req.query.fixture : undefined;
  const list = getChanges().filter((c) => !fid || c.fixtureId === fid);
  res.json(list.slice(0, Math.min(300, Number(req.query.limit) || 100)));
});

app.post('/api/scheduler', (req, res) => {
  if (!cloudMode()) setAutoRefresh(!!req.body?.enabled);
  res.json({ enabled: getSettings().autoRefresh && !cloudMode(), oddsDueNow: oddsDue(getLatest(), keys()) });
});

// ---------- Histórico (append-only; solo se puede liquidar una vez) ----------
app.get('/api/history', (_req, res) => res.json(loadHistory()));

app.post('/api/history', (req, res) => {
  const added = appendHistory((req.body?.entries ?? []) as HistoryEntry[]);
  res.json({ added, total: loadHistory().length });
});

app.post('/api/history/:id/settle', (req, res) => {
  const { result, closingOdds, settledBy } = req.body ?? {};
  try {
    const [e] = settleHistory([{ id: req.params.id, result, closingOdds, by: settledBy === 'auto' ? 'auto' : 'manual' }]);
    res.json(e);
  } catch (err) {
    const se = err as SettleError;
    res.status(se.status ?? 500).json({ error: se.message });
  }
});

// Solo se pueden borrar entradas de DEMOSTRACIÓN (ficticias). Las predicciones reales son inmutables.
app.delete('/api/history/demo', (_req, res) => res.json({ removed: clearDemoHistory() }));

// ---------- Producción: servir el frontend compilado ----------
const dist = path.join(here, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const port = Number(process.env.API_PORT || 8787);
app.listen(port, () => {
  const k = keys();
  console.log(`API en http://localhost:${port}  |  football-data: ${k.footballData ? 'OK' : 'sin clave'}  API-Football: ${k.apiFootball ? 'OK' : 'sin clave'}  Odds API: ${k.odds ? 'OK' : 'sin clave'}`);
  // NBA: comprobación cada minuto (datos cada 30 min, cuotas cada 6 h con créditos)
  let nbaBusy = false;
  setInterval(async () => {
    if (!NBA_ENABLED || nbaBusy || !getSettings().autoRefresh || cloudMode()) return;
    nbaBusy = true;
    try { await nbaTick(nbaKeys(), oddsBudget(keys()).reserve); } catch { /* se reintenta en el siguiente minuto */ } finally { nbaBusy = false; }
  }, 60e3);
  if (k.footballData) {
    startScheduler(keys);
    console.log(`Actualización automática: ${cloudMode() ? 'la hace GitHub (aquí solo a mano)' : getSettings().autoRefresh ? 'activada' : 'desactivada'}`);
  }
});

// Histórico persistente e inmutable: las predicciones solo se añaden y se liquidan una única vez.
import type { BetResult, Fixture, HistoryEntry, Player } from '../src/types';
import { legResult } from '../src/lib/historyUtil';
import { readJsonFile, writeJsonFile } from './util';

const FILE = 'history.json';

export const loadHistory = () => readJsonFile<HistoryEntry[]>(FILE, []);

/** Añade las entradas cuya clave no exista. Las reales entran siempre pendientes. */
export function appendHistory(incoming: HistoryEntry[]): number {
  const h = loadHistory();
  const keys = new Set(h.map((e) => e.key));
  let added = 0;
  for (const e of incoming) {
    if (!e || typeof e.key !== 'string' || keys.has(e.key) || !Array.isArray(e.legs) || typeof e.totalOdds !== 'number') continue;
    h.push(e.demo ? e : { ...e, result: 'pendiente', settledAt: undefined, closingOdds: undefined, createdAt: e.createdAt || new Date().toISOString() });
    keys.add(e.key);
    added++;
  }
  if (added) writeJsonFile(FILE, h);
  return added;
}

export class SettleError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

/** Liquida varias entradas de una vez. Lanza SettleError si alguna ya estaba liquidada o no existe. */
export function settleHistory(items: { id: string; result: Exclude<BetResult, 'pendiente'>; closingOdds?: number; settledOdds?: number; by: 'auto' | 'manual' }[]): HistoryEntry[] {
  const h = loadHistory();
  const done: HistoryEntry[] = [];
  for (const it of items) {
    const e = h.find((x) => x.id === it.id);
    if (!e) throw new SettleError(404, 'No existe');
    if (e.result !== 'pendiente') throw new SettleError(409, 'Esta predicción ya está liquidada y no puede modificarse.');
    if (!['ganada', 'perdida', 'nula'].includes(it.result)) throw new SettleError(400, 'Resultado no válido');
    e.result = it.result;
    if (typeof it.closingOdds === 'number' && it.closingOdds > 1) e.closingOdds = it.closingOdds;
    if (typeof it.settledOdds === 'number' && it.settledOdds >= 1 && it.settledOdds !== e.totalOdds) e.settledOdds = it.settledOdds;
    e.settledAt = new Date().toISOString();
    e.settledBy = it.by;
    done.push(e);
  }
  if (done.length) writeJsonFile(FILE, h);
  return done;
}

/**
 * Apunta el resultado de cada pata (y el marcador) en cuanto su partido termina, también en combinadas ya perdidas:
 * así se ve qué patas fallaron. Es un dato del partido, no cambia la predicción ni su liquidación.
 */
export function updateLegResults(fixtures: Fixture[], players: Player[]): number {
  const h = loadHistory();
  let n = 0;
  for (const e of h) {
    if (e.demo || e.kind !== 'combinada' && !e.daily) continue;
    for (const l of e.legs) {
      if (l.result && l.result !== 'pendiente') continue;
      const r = legResult(l, fixtures, players);
      if (!r) continue;
      const fx = fixtures.find((f) => f.id === l.fixtureId);
      l.result = r;
      if (fx?.score) l.score = `${fx.score.home}-${fx.score.away}`;
      n++;
    }
  }
  if (n) writeJsonFile(FILE, h);
  return n;
}

/** Solo se pueden borrar entradas ficticias de demostración. */
export function clearDemoHistory(): number {
  const h = loadHistory();
  const kept = h.filter((e) => !e.demo);
  writeJsonFile(FILE, kept);
  return h.length - kept.length;
}

// «Mi seguimiento»: las apuestas de la web que cada visitante marca como hechas, con su dinero y su cuota.
// Se guardan en el navegador (localStorage) y, si el usuario tiene cuenta y ha entrado, también en su cuenta (cloud.ts).
import { useEffect, useState } from 'react';
import type { PubBet, PublicData, Result } from './data';

export interface MyBet {
  /** día|tipo de apuesta: identifica la apuesta publicada */
  key: string;
  day: string;
  slot: string;
  title: string;
  /** Resumen de las selecciones, por si la apuesta dejara de estar en los datos */
  picks: string;
  /** Lo que ha apostado el usuario (€) */
  stake: number;
  /** Cuota que le dieron en su casa */
  odds: number;
  /** Cuota publicada cuando la apuntó (para ajustar si se anula alguna selección) */
  pubOdds: number;
  /** Último resultado conocido y cuota final publicada */
  result: Result;
  finalOdds?: number;
  addedAt: string;
  /** Última vez que el usuario la cambió (para unir copias de varios dispositivos) */
  editedAt?: string;
  /** Apuntada sola por el modo automático */
  auto?: boolean;
}

/** Ajustes de «Mi seguimiento», distintos para cada usuario. */
export interface Prefs {
  /** Dinero con el que empieza (€) */
  bank?: number;
  /** Solo cuentan las apuestas desde este día (AAAA-MM-DD); las anteriores se guardan, pero no suman */
  from?: string;
  /** Importe habitual por tipo de apuesta (€) */
  stakes: Record<string, number>;
  /** Tipos que se apuntan solos y desde cuándo (fecha y hora): nunca se apuntan partidos ya empezados en ese momento */
  follow: Record<string, string>;
  /** Apuestas quitadas por el usuario: no se vuelven a apuntar solas ni al unir dispositivos */
  skip: string[];
  editedAt?: string;
}

const KEY = 'fi.misApuestas.v1';
const PREFS = 'fi.seguimiento.v1';
const EVT = 'fi-mis-apuestas';

export const betKey = (b: { day: string; slot: string }) => `${b.day}|${b.slot}`;

function read(): MyBet[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(valid) : [];
  } catch {
    return [];
  }
}
function valid(m: unknown): m is MyBet {
  const x = m as MyBet;
  return !!x && typeof x.key === 'string' && typeof x.day === 'string' && Number.isFinite(x.stake) && x.stake > 0 && Number.isFinite(x.odds) && x.odds > 1;
}
// La cuenta (cloud.ts) se engancha aquí para subir cada cambio; así este archivo no depende de Firebase.
let cloudHook: ((list: MyBet[]) => void) | null = null;
export function setCloudHook(fn: ((list: MyBet[]) => void) | null) {
  cloudHook = fn;
}
export const readMyBets = read;

// ---------- Ajustes ----------
const dayAgo = (n: number) => new Date(Date.now() - n * 86400e3).toLocaleDateString('sv-SE');
/** Limpia unos ajustes leídos del navegador o de la cuenta (nunca se confía en su forma). */
export function cleanPrefs(v: unknown): Prefs {
  const x = (v && typeof v === 'object' ? v : {}) as Partial<Prefs>;
  const rec = <T,>(o: unknown, ok: (y: unknown) => boolean) => Object.fromEntries(Object.entries((o && typeof o === 'object' ? o : {}) as Record<string, T>).filter(([, y]) => ok(y)));
  return {
    ...(Number.isFinite(x.bank) && x.bank! > 0 ? { bank: x.bank } : {}),
    ...(typeof x.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.from) ? { from: x.from } : {}),
    stakes: rec<number>(x.stakes, (y) => Number.isFinite(y) && (y as number) > 0),
    follow: rec<string>(x.follow, (y) => typeof y === 'string' && !Number.isNaN(Date.parse(y))),
    // Las quitadas hace más de 4 meses ya no están en los datos publicados: no hace falta recordarlas
    skip: Array.isArray(x.skip) ? x.skip.filter((k) => typeof k === 'string' && k.slice(0, 10) >= dayAgo(120)) : [],
    ...(typeof x.editedAt === 'string' ? { editedAt: x.editedAt } : {}),
  };
}
export function readPrefs(): Prefs {
  try {
    return cleanPrefs(JSON.parse(localStorage.getItem(PREFS) ?? '{}'));
  } catch {
    return cleanPrefs({});
  }
}
/** Guarda los ajustes. fromCloud = true: vienen de la cuenta, no se vuelven a subir. */
export function writePrefs(p: Prefs, fromCloud = false) {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p));
  } catch { /* almacenamiento bloqueado */ }
  if (!fromCloud) cloudHook?.(read());
  window.dispatchEvent(new Event(EVT));
}
/** Une los ajustes de dos dispositivos: mandan los últimos guardados; las apuestas quitadas se suman. */
export function mergePrefs(a: Prefs, b: Prefs): Prefs {
  const last = (b.editedAt ?? '') > (a.editedAt ?? '') ? b : a;
  return { ...last, skip: [...new Set([...a.skip, ...b.skip])] };
}
export function usePrefs(): Prefs {
  const [p, setP] = useState<Prefs>(readPrefs);
  useEffect(() => {
    const on = () => setP(readPrefs());
    window.addEventListener(EVT, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener('storage', on); };
  }, []);
  return p;
}
/** Sustituye la lista local por la de la cuenta (sin volver a subirla). */
export function replaceMyBets(list: MyBet[]) {
  write(list.filter(valid), true);
}

function write(list: MyBet[], fromCloud = false) {
  if (!fromCloud) cloudHook?.(list);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* almacenamiento lleno o bloqueado (modo privado): no se guarda */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Lista de mis apuestas, sincronizada entre componentes y pestañas. */
export function useMyBets(): MyBet[] {
  const [list, setList] = useState<MyBet[]>(read);
  useEffect(() => {
    const on = () => setList(read());
    window.addEventListener(EVT, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener('storage', on); };
  }, []);
  return list;
}

function makeMyBet(bet: PubBet, stake: number, odds: number, prev?: MyBet): MyBet {
  const key = betKey(bet);
  return {
    key, day: bet.day, slot: bet.slot, title: bet.title,
    picks: bet.legs.length ? bet.legs.map((l) => `${l.pick} (${l.match})`).join(' + ') : prev?.picks ?? '',
    stake: Math.round(stake * 100) / 100, odds: Math.round(odds * 100) / 100,
    pubOdds: prev?.pubOdds ?? bet.odds, result: bet.result, finalOdds: bet.result === 'pendiente' ? undefined : bet.odds,
    addedAt: prev?.addedAt ?? new Date().toISOString(), editedAt: new Date().toISOString(),
  };
}

export function saveMyBet(bet: PubBet, stake: number, odds: number) {
  const list = read();
  const key = betKey(bet);
  const p = readPrefs();
  if (p.skip.includes(key)) writePrefs({ ...p, skip: p.skip.filter((k) => k !== key) }, true);
  write([...list.filter((m) => m.key !== key), makeMyBet(bet, stake, odds, list.find((m) => m.key === key))]);
}

/** Quita apuestas y lo recuerda, para que el modo automático u otro dispositivo no las vuelvan a poner. */
function forget(keys: string[]) {
  const p = readPrefs();
  writePrefs({ ...p, skip: [...new Set([...p.skip, ...keys])] }, true);
  write(read().filter((m) => !keys.includes(m.key)));
}
export const removeMyBet = (key: string) => forget([key]);
export const clearMyBets = () => forget(read().map((m) => m.key));

/**
 * Modo automático: apunta las apuestas de los tipos que sigue el usuario, con su importe habitual y la cuota publicada.
 * Solo las que aún no habían empezado cuando lo activó (nada de apuntar a toro pasado).
 */
export function autoTrack(data: PublicData) {
  const p = readPrefs();
  const list = read();
  const add = data.bets.filter((b) => {
    const since = p.follow[b.slot];
    if (!since || !p.stakes[b.slot] || !b.legs.length) return false;
    const first = Math.min(...b.legs.map((l) => new Date(l.kickoff).getTime()));
    return first > new Date(since).getTime() && !p.skip.includes(betKey(b)) && !list.some((m) => m.key === betKey(b));
  }).map((b) => ({ ...makeMyBet(b, p.stakes[b.slot], b.odds), auto: true }));
  if (add.length) write([...list, ...add]);
}

/** Copia los resultados publicados a mis apuestas (así se conservan aunque la apuesta salga de los datos). */
export function syncMyBets(data: PublicData) {
  const list = read();
  let changed = false;
  for (const m of list) {
    const b = data.bets.find((x) => betKey(x) === m.key);
    if (!b) continue;
    const finalOdds = b.result === 'pendiente' ? undefined : b.odds;
    if (b.result !== m.result || finalOdds !== m.finalOdds) {
      m.result = b.result;
      m.finalOdds = finalOdds;
      changed = true;
    }
  }
  if (changed) write(list);
}

/**
 * Ganancia de una apuesta mía: acertada → apostado × (cuota − 1); fallada → −apostado; nula o pendiente → 0.
 * Si la casa anuló alguna selección de una combinada, la cuota final baja en la misma proporción que la publicada.
 */
export function myProfit(m: MyBet): number {
  if (m.result === 'perdida') return -m.stake;
  if (m.result !== 'ganada') return 0;
  const adj = m.finalOdds && m.pubOdds ? m.finalOdds / m.pubOdds : 1;
  return Math.round(m.stake * (m.odds * adj - 1) * 100) / 100;
}

/** Copia de seguridad (archivo JSON) y restauración. */
export function exportMyBets() {
  const blob = new Blob([JSON.stringify({ app: 'football-intel', version: 1, bets: read() }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `mis-apuestas-${new Date().toLocaleDateString('sv-SE')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export async function importMyBets(file: File): Promise<number> {
  const v = JSON.parse(await file.text());
  const incoming = (Array.isArray(v) ? v : v?.bets ?? []).filter(valid) as MyBet[];
  if (!incoming.length) throw new Error('vacío');
  const map = new Map(read().map((m) => [m.key, m]));
  for (const m of incoming) map.set(m.key, m);
  write([...map.values()]);
  return incoming.length;
}

/** Lee un número escrito a la española («10,50») o con punto. */
export const parseNum = (s: string) => Number(s.replace(/\s|€/g, '').replace(',', '.'));

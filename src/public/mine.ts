// «Mis apuestas»: las apuestas de la web que cada visitante marca como hechas, con su dinero y su cuota.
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
}

const KEY = 'fi.misApuestas.v1';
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

export function saveMyBet(bet: PubBet, stake: number, odds: number) {
  const list = read();
  const key = betKey(bet);
  const prev = list.find((m) => m.key === key);
  const item: MyBet = {
    key, day: bet.day, slot: bet.slot, title: bet.title,
    picks: bet.legs.length ? bet.legs.map((l) => `${l.pick} (${l.match})`).join(' + ') : prev?.picks ?? '',
    stake: Math.round(stake * 100) / 100, odds: Math.round(odds * 100) / 100,
    pubOdds: prev?.pubOdds ?? bet.odds, result: bet.result, finalOdds: bet.result === 'pendiente' ? undefined : bet.odds,
    addedAt: prev?.addedAt ?? new Date().toISOString(), editedAt: new Date().toISOString(),
  };
  write([...list.filter((m) => m.key !== key), item]);
}

export function removeMyBet(key: string) {
  write(read().filter((m) => m.key !== key));
}
export function clearMyBets() {
  write([]);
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

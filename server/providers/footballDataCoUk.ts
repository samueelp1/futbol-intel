// football-data.co.uk — CSV gratuitos (sin clave) con estadísticas por partido de las 5 grandes ligas:
// tiros, tiros a puerta, córneres, faltas, tarjetas y, en Inglaterra, el árbitro. Se actualizan 2 veces por semana.
// Formato: https://www.football-data.co.uk/notes.txt
import type { CompetitionId } from '../../src/types';
import { cachedJson, readJsonFile, writeJsonFile } from '../util';

const BASE = 'https://www.football-data.co.uk';
export const CO_UK_DIV: Partial<Record<CompetitionId, string>> = { PL: 'E0', PD: 'SP1', BL1: 'D1', SA: 'I1', FL1: 'F1' };

export interface CoUkRow {
  div: string;
  date: string; // ISO yyyy-mm-dd
  home: string;
  away: string;
  fthg?: number;
  ftag?: number;
  /** Hora de inicio (hora del Reino Unido) y temporada (solo en las ligas «extra», p. ej. "2026") */
  time?: string;
  season?: string;
  /** xG del partido (publicado desde la temporada 2026/27) */
  hxg?: number; axg?: number;
  referee?: string;
  hs?: number; as?: number; hst?: number; ast?: number; hf?: number; af?: number;
  hc?: number; ac?: number; hy?: number; ay?: number; hr?: number; ar?: number;
  /** Cuotas prepartido (solo en fixtures.csv y en partidos jugados): bet365 y bwin 1X2, bet365 más/menos 2,5 y hándicap asiático */
  odds?: { b365?: [number, number, number]; bw?: [number, number, number]; b365o25?: number; b365u25?: number; ahLine?: number; b365ahH?: number; b365ahA?: number };
}

/** División de football-data.co.uk → competición (ligas con cuotas de bet365/bwin en fixtures.csv). */
export const CO_UK_COMP: Record<string, CompetitionId> = { E0: 'PL', SP1: 'PD', D1: 'BL1', I1: 'SA', F1: 'FL1', N1: 'DED', P1: 'PPL', T1: 'TSL' };

/** Código de temporada: 2026/27 → "2627" (la temporada empieza en julio). */
export function seasonCode(d = new Date()) {
  const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${String(y).slice(2)}${String(y + 1).slice(2)}`;
}

export function parseCsv(text: string): CoUkRow[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = lines[0].split(',').map((h) => h.trim());
  const ix = (k: string) => head.indexOf(k);
  const num = (v?: string) => (v === undefined || v.trim() === '' || isNaN(Number(v)) ? undefined : Number(v));
  const out: CoUkRow[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const get = (k: string) => (ix(k) >= 0 ? c[ix(k)]?.trim() : undefined);
    const [dd, mm, yy] = (get('Date') ?? '').split('/');
    // Formato de las ligas principales (HomeTeam, FTHG…) o de las «extra» (Home, HG…)
    const home = get('HomeTeam') || get('Home'), away = get('AwayTeam') || get('Away');
    if (!dd || !mm || !yy || !home || !away) continue;
    const year = yy.length === 2 ? `20${yy}` : yy;
    out.push({
      div: get('Div') ?? get('League') ?? '', date: `${year}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`, home, away,
      fthg: num(get('FTHG') ?? get('HG')), ftag: num(get('FTAG') ?? get('AG')), referee: get('Referee') || undefined,
      time: get('Time') || undefined, season: get('Season') || undefined, hxg: num(get('HxG')), axg: num(get('AxG')),
      hs: num(get('HS')), as: num(get('AS')), hst: num(get('HST')), ast: num(get('AST')), hf: num(get('HF')), af: num(get('AF')),
      hc: num(get('HC')), ac: num(get('AC')), hy: num(get('HY')), ay: num(get('AY')), hr: num(get('HR')), ar: num(get('AR')),
      odds: oddsOf(get),
    });
  }
  return out;
}

/** Cuotas de una fila: solo mercados completos y precios válidos (> 1). */
function oddsOf(get: (k: string) => string | undefined): CoUkRow['odds'] {
  const n = (k: string) => { const v = Number(get(k)); return v > 1 ? v : undefined; };
  const trio = (p: string): [number, number, number] | undefined => { const h = n(`${p}H`), d = n(`${p}D`), a = n(`${p}A`); return h && d && a ? [h, d, a] : undefined; };
  const o = { b365: trio('B365'), bw: trio('BW'), b365o25: n('B365>2.5'), b365u25: n('B365<2.5'), ahLine: get('AHh') !== undefined && get('AHh') !== '' && !isNaN(Number(get('AHh'))) ? Number(get('AHh')) : undefined, b365ahH: n('B365AHH'), b365ahA: n('B365AHA') };
  return o.b365 || o.bw || o.b365o25 || o.b365ahH ? o : undefined;
}

const UA = { 'User-Agent': 'Mozilla/5.0 (football-betting-intelligence; uso personal)' };

/** Partidos jugados de la temporada de una liga (caché 12 h: el archivo se actualiza ~2 veces por semana). */
export async function coUkSeason(comp: CompetitionId, force: boolean) {
  const div = CO_UK_DIV[comp];
  if (!div) return null;
  const r = await cachedJson<string>('football-data.co.uk', `${BASE}/mmz4281/${seasonCode()}/${div}.csv`, UA, 720, force, undefined, true);
  return { rows: parseCsv(r.data), fetchedAt: r.fetchedAt };
}

/** CSV de cualquier liga de football-data.co.uk por ruta (p. ej. "mmz4281/2627/P1.csv" o "new/NOR.csv"). Caché 12 h. */
export async function coUkCsv(path: string, force: boolean) {
  const r = await cachedJson<string>('football-data.co.uk', `${BASE}/${path}`, UA, 720, force, undefined, true);
  return { rows: parseCsv(r.data), fetchedAt: r.fetchedAt };
}

/** Igual que coUkCsv pero con caché a medida (temporadas pasadas: no cambian, se guardan 30 días). */
export async function coUkCsvLong(path: string, ttlMin: number) {
  const r = await cachedJson<string>('football-data.co.uk', `${BASE}/${path}`, UA, ttlMin, false, undefined, true);
  return { rows: parseCsv(r.data), fetchedAt: r.fetchedAt };
}

/**
 * Próximos partidos con cuotas de bet365 y bwin (y el árbitro en las ligas inglesas). Caché 3 h. El archivo se
 * actualiza ~2 veces por semana; `oddsAt` es la fecha de publicación (cabecera Last-Modified) si el servidor la da.
 */
export async function coUkFixtures(force: boolean) {
  const r = await cachedJson<string>('football-data.co.uk', `${BASE}/fixtures.csv`, UA, 180, force, (h) => {
    const lm = h.get('last-modified');
    writeJsonFile('coUkFixturesMeta.json', { lastModified: lm ? new Date(lm).toISOString() : undefined });
  }, true);
  const meta = readJsonFile<{ lastModified?: string }>('coUkFixturesMeta.json', {});
  return { rows: parseCsv(r.data), fetchedAt: r.fetchedAt, oddsAt: meta.lastModified ?? r.fetchedAt };
}

/** "M Oliver" ↔ "Michael Oliver": mismo apellido y misma inicial del nombre. */
export function sameReferee(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const x = norm(a), y = norm(b);
  if (!x.length || !y.length) return false;
  if (x[x.length - 1] !== y[y.length - 1]) return false;
  return x.length === 1 || y.length === 1 || x[0][0] === y[0][0];
}

export interface RefereeStats { name: string; games: number; yellowPerGame: number; redPerGame: number; foulsPerGame?: number }

/** Media de tarjetas por partido de cada árbitro (solo filas con árbitro: ligas inglesas). */
export function refereeTable(rows: CoUkRow[]): RefereeStats[] {
  const m = new Map<string, { g: number; y: number; r: number; f: number; fg: number }>();
  for (const row of rows) {
    if (!row.referee || row.hy === undefined || row.ay === undefined) continue;
    const cur = m.get(row.referee) ?? { g: 0, y: 0, r: 0, f: 0, fg: 0 };
    cur.g++;
    cur.y += row.hy + row.ay;
    cur.r += (row.hr ?? 0) + (row.ar ?? 0);
    if (row.hf !== undefined && row.af !== undefined) { cur.f += row.hf + row.af; cur.fg++; }
    m.set(row.referee, cur);
  }
  return [...m.entries()].map(([name, v]) => ({ name, games: v.g, yellowPerGame: v.y / v.g, redPerGame: v.r / v.g, foulsPerGame: v.fg ? v.f / v.fg : undefined }));
}

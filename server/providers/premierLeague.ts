// premierleague.com (web oficial de la Premier League): estadísticas de temporada de cada jugador (tiros, tiros
// a puerta, faltas...). Es la API que usa la propia web para sus tablas de estadísticas; no está documentada:
// si cambia o falla se usa la última copia guardada y se avisa (nunca se inventan datos).
import { cachedJson } from '../util';

const BASE = 'https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v2/competitions/8/seasons';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json',
  Origin: 'https://www.premierleague.com',
  Referer: 'https://www.premierleague.com/',
};

interface LbRow {
  playerMetadata: { id: string; name: string; firstName?: string; lastName?: string; position?: string; currentTeam?: { name: string; shortName?: string } };
  stats: Record<string, number>;
}
interface LbPage { pagination: { _next: string | null }; data: LbRow[] }

export interface PlSeasonRow {
  /** Identificador Opta del jugador (coincide con el campo «code» de Fantasy Premier League) */
  optaId: string;
  name: string;
  team: string;
  minutes: number;
  /** Tiros totales, bloqueados incluidos (como cuentan las casas): totalShots de la web excluye los bloqueados */
  shots: number;
  sot: number;
  fouls: number;
}

/** Año de inicio de la temporada en curso (julio en adelante = temporada nueva). */
export const plSeason = (now = new Date()) => (now.getUTCMonth() + 1 >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);

/**
 * Totales de la temporada de todos los jugadores (páginas de 100). ttlMin: antigüedad máxima de la copia.
 * Si la web falla, se devuelve la última copia guardada (stale = true).
 */
export async function plPlayerSeason(season: number, ttlMin: number, force: boolean): Promise<{ rows: PlSeasonRow[]; fetchedAt: string; stale: boolean }> {
  const rows: PlSeasonRow[] = [];
  let next: string | null = '';
  let fetchedAt = '', stale = false;
  for (let page = 0; next !== null && page < 20; page++) {
    const url = `${BASE}/${season}/players/stats/leaderboard?_limit=100${next ? `&_next=${encodeURIComponent(next)}` : ''}`;
    // La URL es larga y el cursor va al final: cada página lleva su propio fichero de caché
    const suffix = `p${page}`;
    let r: { data: LbPage; fetchedAt: string };
    try {
      r = await cachedJson<LbPage>('premierleague.com (estadísticas)', url, HEADERS, ttlMin, force, undefined, false, suffix);
    } catch (e) {
      try { r = await cachedJson<LbPage>('premierleague.com (estadísticas)', url, HEADERS, 365 * 1440, false, undefined, false, suffix); stale = true; } catch { if (page === 0) throw e; break; }
    }
    for (const x of r.data.data ?? []) {
      const s = x.stats ?? {};
      if (s.totalShots === undefined && s.timePlayed === undefined) throw new Error('premierleague.com ha cambiado el formato de sus estadísticas');
      rows.push({
        optaId: String(x.playerMetadata.id), name: x.playerMetadata.name, team: x.playerMetadata.currentTeam?.name ?? '',
        minutes: s.timePlayed ?? 0, shots: (s.totalShots ?? 0) + (s.blockedShots ?? 0), sot: s.shotsOnTargetIncGoals ?? 0, fouls: s.totalFoulsConceded ?? 0,
      });
    }
    if (!fetchedAt || r.fetchedAt < fetchedAt) fetchedAt = r.fetchedAt;
    next = r.data.pagination?._next ?? null;
  }
  return { rows, fetchedAt, stale };
}

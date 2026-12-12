// Estado del servidor (fuentes, cuotas de uso, programador, bitácora): lo sirve /api/status y lo exporta la
// actualización programada de GitHub (status.json de la página publicada).
import { COMPETITION_IDS } from '../src/types';
import { afQuota } from './providers/apiFootball';
import { fdQuota } from './providers/footballData';
import { oddsCacheAgeMin, oddsQuota } from './providers/oddsApi';
import { opState } from './providers/oddsPapi';
import { schedulerStatus } from './scheduler';
import type { Keys } from './snapshot';
import { currentRun, getLatest, getRuns, getVersion } from './state';
import { fetchLog } from './util';

export function buildStatus(k: Keys) {
  const ds = getLatest();
  const oddsAges = k.odds ? Object.fromEntries(COMPETITION_IDS.map((c) => [c, oddsCacheAgeMin(c, k.odds!, k.oddsRegions)])) : {};
  return {
    serverTime: new Date().toISOString(),
    liveAvailable: !!k.footballData,
    version: getVersion(),
    latestAt: ds?.generatedAt,
    running: currentRun(),
    providers: [
      { id: 'football-data', name: 'football-data.org', configured: !!k.footballData, env: 'FOOTBALL_DATA_KEY', covers: 'Calendario, resultados, clasificaciones, árbitros', docs: 'https://www.football-data.org/documentation/quickstart', limits: `10 peticiones/min (gratis). Europa League y Copa del Rey no incluidas (su calendario sale de The Odds API).${fdQuota.availableMinute !== undefined ? ` · Disponibles este minuto: ${fdQuota.availableMinute}` : ''}` },
      { id: 'api-football', name: 'API-Football (api-sports.io)', configured: !!k.apiFootball, env: 'API_FOOTBALL_KEY', covers: 'Lesiones, sanciones, alineaciones confirmadas, contraste de calendario', docs: 'https://www.api-football.com/documentation-v3', limits: `100 peticiones/día; plan gratuito: solo ayer/hoy/mañana y sin estadísticas de la temporada actual.${afQuota.remaining !== undefined ? ` · Quedan hoy: ${afQuota.remaining}` : ''}` },
      { id: 'odds-api', name: 'The Odds API', configured: !!k.odds, env: 'ODDS_API_KEY', covers: 'Cuotas 1X2 de Winamax y otras casas (fútbol)', docs: 'https://the-odds-api.com/liveapi/guides/v4/', limits: `500 créditos/mes; fútbol solo 1X2 (1 crédito por competición); solo se descarga si hay partidos próximos.${oddsQuota.remaining !== undefined ? ` · Quedan: ${oddsQuota.remaining}` : ''}` },
      { id: 'bsd', name: 'BSD (sports.bzzoiro.com)', configured: !!k.bsd, env: 'BSD_API_KEY', covers: 'Lesiones, sanciones, alineaciones, árbitros, resultados y estadísticas con xG de Champions y Europa League', docs: 'https://sports.bzzoiro.com/docs/football/', limits: '7.500 consultas/día (gratis). No indica de dónde saca los datos: se contrasta con el resto.' },
      { id: 'oddspapi', name: 'OddsPapi', configured: !!k.oddsPapi, env: 'ODDSPAPI_KEY', covers: 'Cuotas de Winamax de goles, ambos marcan, goles por equipo, doble oportunidad y córneres (5 grandes ligas, Champions y Europa League)', docs: 'https://oddspapi.io/en/docs', limits: `250 consultas/mes (2 por descarga, repartidas en el mes; el contador de la cuenta es gratis).${opState().requestCount !== undefined ? ` · Gastadas: ${opState().requestCount}/${opState().requestLimit}` : ''}` },
    ],
    quotas: { footballData: fdQuota, apiFootball: afQuota, odds: oddsQuota, oddsAgesMin: oddsAges },
    scheduler: schedulerStatus(k),
    runs: getRuns().slice(0, 20),
    fetchLog: fetchLog.slice(-40).reverse(),
  };
}

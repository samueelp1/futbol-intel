// Estado del servidor (fuentes, cuotas de uso, programador, bitácora): lo sirve /api/status y lo exporta la
// actualización programada de GitHub (status.json de la página publicada).
import { COMPETITION_IDS } from '../src/types';
import { afQuota } from './providers/apiFootball';
import { fdQuota } from './providers/footballData';
import { oddsCacheAgeMin, oddsQuota } from './providers/oddsApi';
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
      { id: 'football-data', name: 'football-data.org', configured: !!k.footballData, env: 'FOOTBALL_DATA_KEY', covers: 'Calendario, resultados, clasificaciones, árbitros', docs: 'https://www.football-data.org/documentation/quickstart', limits: `10 peticiones/min (gratis). Europa League no incluida.${fdQuota.availableMinute !== undefined ? ` · Disponibles este minuto: ${fdQuota.availableMinute}` : ''}` },
      { id: 'api-football', name: 'API-Football (api-sports.io)', configured: !!k.apiFootball, env: 'API_FOOTBALL_KEY', covers: 'Lesiones, sanciones, alineaciones confirmadas, contraste de calendario', docs: 'https://www.api-football.com/documentation-v3', limits: `100 peticiones/día; plan gratuito: solo ayer/hoy/mañana y sin estadísticas de la temporada actual.${afQuota.remaining !== undefined ? ` · Quedan hoy: ${afQuota.remaining}` : ''}` },
      { id: 'odds-api', name: 'The Odds API', configured: !!k.odds, env: 'ODDS_API_KEY', covers: 'Cuotas 1X2 de Winamax y otras casas (fútbol); 1X2, totales y hándicaps (NBA)', docs: 'https://the-odds-api.com/liveapi/guides/v4/', limits: `500 créditos/mes; fútbol solo 1X2 (1 crédito por competición), NBA 3 créditos (máx. 1 vez al día); solo se descarga si hay partidos próximos.${oddsQuota.remaining !== undefined ? ` · Quedan: ${oddsQuota.remaining}` : ''}` },
    ],
    quotas: { footballData: fdQuota, apiFootball: afQuota, odds: oddsQuota, oddsAgesMin: oddsAges },
    scheduler: schedulerStatus(k),
    runs: getRuns().slice(0, 20),
    fetchLog: fetchLog.slice(-40).reverse(),
  };
}

// Claves de las APIs: solo del entorno del servidor (.env en el ordenador, secretos cifrados en GitHub Actions).
import type { Keys } from './snapshot';

export const readKeys = (): Keys => ({
  footballData: process.env.FOOTBALL_DATA_KEY?.trim() || undefined,
  apiFootball: process.env.API_FOOTBALL_KEY?.trim() || undefined,
  apiFootballSeason: Number(process.env.API_FOOTBALL_SEASON || new Date().getFullYear() - (new Date().getMonth() < 6 ? 1 : 0)),
  odds: process.env.ODDS_API_KEY?.trim() || undefined,
  oddsRegions: process.env.ODDS_API_REGIONS || 'eu',
  oddsPapi: process.env.ODDSPAPI_KEY?.trim() || undefined,
  bsd: process.env.BSD_API_KEY?.trim() || undefined,
});

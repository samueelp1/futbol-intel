// Genera server/data/public.json con los datos guardados (sin consultar ninguna API). Lo usa runOnce en GitHub;
// en el ordenador sirve para probar la página pública: npm.cmd run public:data && npm.cmd run publish:static
import type { DailyDay, Dataset, HistoryEntry } from '../src/types';
import { buildPublicData } from './publicData';
import { readJsonFile, writeJsonFile } from './util';

export function writePublicData(): boolean {
  const ds = readJsonFile<Dataset | null>('snapshot.json', null);
  if (!ds || ds.mode !== 'live') return false;
  writeJsonFile('public.json', buildPublicData(ds, readJsonFile<HistoryEntry[]>('history.json', []), readJsonFile<Record<string, DailyDay>>('dailyLog.json', {})));
  return true;
}

if (process.argv[1] && /buildPublic\.ts$/.test(process.argv[1])) {
  console.log(writePublicData() ? 'public.json generado.' : 'No hay instantánea en vivo en server/data.');
}

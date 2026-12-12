// Una sola actualización, sin servidor: la usa GitHub Actions cada 15 min (y sirve en local: npm.cmd run once).
// Hace lo mismo que una comprobación del programador (datos, cuotas con presupuesto, alineaciones, cartera diaria,
// liquidación), actualiza la NBA si está activada y toca, y guarda status.json para la página publicada. Después termina.
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// En el ordenador, las claves vienen del .env; en GitHub, de los secretos cifrados (variables de entorno)
const envFile = path.join(here, '..', '.env');
if (fs.existsSync(envFile)) dotenv.config({ path: envFile });

const { readKeys } = await import('./keys');
const { getLatest, runRefresh } = await import('./state');
const { oddsBudget, schedulerTick } = await import('./scheduler');
const { getNba, nbaTick } = await import('./nba');
const { buildStatus } = await import('./status');
const { CACHE_DIR, DATA_DIR, writeJsonFile } = await import('./util');

// Semilla de cuotas (server/cache-seed, del ordenador): se copia a la caché si falta o si es más reciente.
// Evita gastar créditos para recuperar cuotas que ya se descargaron antes de pasar a GitHub.
const seedDir = path.join(here, 'cache-seed');
if (fs.existsSync(seedDir)) {
  const at = (p: string) => { try { return new Date((JSON.parse(fs.readFileSync(p, 'utf8')) as { fetchedAt: string }).fetchedAt).getTime(); } catch { return 0; } };
  for (const f of fs.readdirSync(seedDir)) {
    const dst = path.join(CACHE_DIR, f);
    if (!fs.existsSync(dst) || at(path.join(seedDir, f)) > at(dst)) fs.copyFileSync(path.join(seedDir, f), dst);
  }
}

// La caché viaja entre ejecuciones de GitHub: se borran las respuestas de hace más de 14 días para que no crezca
for (const f of fs.readdirSync(CACHE_DIR)) {
  const p = path.join(CACHE_DIR, f);
  try { if (Date.now() - fs.statSync(p).mtimeMs > 14 * 86400e3) fs.unlinkSync(p); } catch { /* ignorar */ }
}

const k = readKeys();
if (!k.footballData) {
  console.error('Falta FOOTBALL_DATA_KEY: añade los secretos del repositorio (ver README, «Página automática en GitHub»).');
  process.exit(1);
}

const fileSig = (n: string) => { try { return fs.readFileSync(path.join(DATA_DIR, n), 'utf8').length + ':' + fs.statSync(path.join(DATA_DIR, n)).mtimeMs; } catch { return ''; } };
const before = { v: getLatest()?.version, nba: getNba()?.generatedAt, h: fileSig('history.json') };
const did: string[] = [];

// Sin instantánea guardada (primera ejecución o caché perdida): una actualización base, sin gastar créditos de cuotas;
// la comprobación siguiente ya decide qué cuotas tocan con el presupuesto del mes.
if (!getLatest() || getLatest()!.mode !== 'live') {
  await runRefresh(k, 'inicio', { force: [], oddsRefresh: [] });
  did.push('instantánea inicial');
}
const tick = await schedulerTick(k);
if (tick) did.push(tick);
// Lanzada a mano desde GitHub: se regeneran los datos aunque la instantánea sea reciente (sin gastar créditos de cuotas)
else if (process.env.FORCE_REFRESH === 'true') {
  await runRefresh(k, 'manual', { force: [], oddsRefresh: [] });
  did.push('actualización manual');
}
const { NBA_ENABLED } = await import('../src/features');
if (NBA_ENABLED) try {
  await nbaTick({ bdl: process.env.BALLDONTLIE_KEY?.trim() || undefined, odds: k.odds, oddsRegions: k.oddsRegions }, oddsBudget(k).reserve);
} catch (e) {
  did.push(`NBA: error (${(e as Error).message})`);
}

// Prueba única de BSD (se retira cuando se haya revisado el resultado)
const bsdKey = process.env.BSD_API_KEY?.trim();
if (bsdKey) try { const m = await (await import('./bsdProbe')).bsdProbe(bsdKey); if (m) did.push(m); } catch (e) { did.push(`BSD: error (${(e as Error).message})`); }

// Estado para la página (sin el registro de URLs consultadas)
writeJsonFile('status.json', { ...buildStatus(k), running: null, fetchLog: [] });
// Datos ya calculados para la página pública (public.json)
try { (await import('./buildPublic')).writePublicData(); } catch (e) { did.push(`página pública: error (${(e as Error).message})`); }

const changed = before.v !== getLatest()?.version || before.nba !== getNba()?.generatedAt || before.h !== fileSig('history.json');
console.log(`${new Date().toLocaleString('es-ES')} · ${did.length ? did.join(' · ') : 'nada que actualizar'} · ${changed ? 'hay cambios' : 'sin cambios'}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
process.exit(0);

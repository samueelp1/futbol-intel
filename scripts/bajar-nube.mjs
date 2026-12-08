// Baja de la página publicada en GitHub la última instantánea (partidos, cuotas, análisis), los cambios recientes y
// la NBA, si son más nuevos que los del ordenador. Lo usa «Abrir Football Intel.bat» antes de arrancar el servidor:
// así el servidor local enseña lo mismo que GitHub sin gastar ninguna petición de las APIs.
// (El histórico y la cartera diaria llegan aparte con «git pull».)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://samueelp1.github.io/futbol-intel/';
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'data');

const readLocal = (n) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, n), 'utf8')); } catch { return null; } };
async function get(n) {
  try {
    const r = await fetch(`${BASE}${n}?v=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
const time = (d) => (d?.generatedAt ? new Date(d.generatedAt).getTime() : 0);
const ago = (d) => `${Math.round((Date.now() - time(d)) / 60000)} min`;
const save = (n, d) => fs.writeFileSync(path.join(dataDir, n), JSON.stringify(d));

fs.mkdirSync(dataDir, { recursive: true });

// Fútbol
const snap = await get('snapshot.json');
const local = readLocal('snapshot.json');
if (!snap?.generatedAt) {
  console.log('  No se ha podido bajar la instantánea de GitHub: se usan los datos del ordenador.');
} else if (time(snap) <= time(local)) {
  console.log(`  Partidos y cuotas: los del ordenador ya están al día (de hace ${ago(local)}).`);
} else {
  // La página publicada no lleva escudos (están en otros dominios): se recuperan los que ya había en el ordenador
  for (const [id, t] of Object.entries(snap.teams ?? {})) if (!t.crest && local?.teams?.[id]?.crest) t.crest = local.teams[id].crest;
  save('snapshot.json', snap);
  const changes = await get('changes.json');
  if (Array.isArray(changes)) save('changes.json', changes);
  console.log(`  Partidos y cuotas: bajados de GitHub (de hace ${ago(snap)}).`);
}

// NBA (solo si la página publicada la trae: ahora está desactivada)
const nba = await get('nba.json');
if (nba?.generatedAt && time(nba) > time(readLocal('nba_snapshot.json'))) {
  save('nba_snapshot.json', nba);
  console.log(`  NBA: bajada de GitHub (de hace ${ago(nba)}).`);
}

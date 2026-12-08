// Genera la copia de SOLO LECTURA para publicarla como Artifact privado (carpeta publish/):
//   1. Incrusta el JS y el CSS de dist-static/ en una sola página (el visor no admite módulos sueltos).
//   2. Exporta los datos más recientes: del servidor si está encendido, si no de server/data/.
//   3. Comprueba que NINGÚN archivo contiene las claves del .env (si las encuentra, aborta).
// Uso: npm.cmd run publish:static
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist-static');
const out = path.join(root, 'publish');
const dataDir = path.join(root, 'server', 'data');
fs.mkdirSync(out, { recursive: true });

// ---------- 1) Página con todo incrustado ----------
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const cssHref = /<link rel="stylesheet"[^>]*href="([^"]+\.css)"[^>]*>/.exec(html)?.[1];
const jsSrc = /<script type="module"[^>]*src="([^"]+\.js)"[^>]*><\/script>/.exec(html)?.[1];
if (!cssHref || !jsSrc) throw new Error('No se encontraron los recursos compilados en dist-static/index.html');
const css = fs.readFileSync(path.join(dist, cssHref), 'utf8');
const js = fs.readFileSync(path.join(dist, jsSrc), 'utf8').replace(/<\/script/gi, '<\\/script');
const page = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Football Betting Intelligence</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500&display=swap">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${js}</script>
</body>
</html>
`;
fs.rmSync(path.join(out, 'football-intel.html'), { force: true });
fs.writeFileSync(path.join(out, 'index.html'), page);

// ---------- 2) Datos ----------
async function api(p) {
  try {
    const r = await fetch(`http://localhost:${process.env.API_PORT || 8787}${p}`, { signal: AbortSignal.timeout(8000) });
    return r.ok ? await r.json() : undefined;
  } catch {
    return undefined;
  }
}
const readFile = (n, fb) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, n), 'utf8')); } catch { return fb; } };

let snapshot = await api('/api/snapshot');
const fromServer = !!snapshot && !snapshot.error;
if (!fromServer) snapshot = readFile('snapshot.json', null);
if (!snapshot) throw new Error('No hay datos en vivo que publicar: arranca la app (npm.cmd run dev) y espera a la primera actualización.');
const changes = (fromServer && (await api('/api/changes?limit=300'))) || readFile('changes.json', []);
const history = ((fromServer && (await api('/api/history'))) || readFile('history.json', [])).filter((e) => !e.demo);
let status = fromServer ? await api('/api/status') : readFile('status.json', undefined);

// Escudos alojados en otros dominios: el visor los bloquea → se usan iniciales
for (const t of Object.values(snapshot.teams)) delete t.crest;
status = {
  serverTime: new Date().toISOString(), liveAvailable: true, version: snapshot.version ?? 1, latestAt: snapshot.generatedAt, running: null,
  providers: (status?.providers ?? []).map(({ id, name, configured, env, covers, docs, limits }) => ({ id, name, configured, env, covers, docs, limits })),
  quotas: status?.quotas ?? { footballData: {}, apiFootball: {}, odds: readFile('quota-odds.json', {}), oddsAgesMin: {} },
  scheduler: status?.scheduler ?? { enabled: false, everyMin: { base: 30, lineups: 5, lineupWindow: 75 }, watchingLineups: [], oddsBudget: { reserve: 0, daysLeft: 0, costPerComp: 3 }, oddsDueNow: [], apiFootball: { reserve: 8 } },
  runs: status?.runs ?? readFile('runs.json', []).slice(0, 20),
  fetchLog: [], // no se publica el registro de URLs consultadas
};
// NBA solo si está activada en src/features.ts
const nbaOn = /NBA_ENABLED\s*=\s*true/.test(fs.readFileSync(path.join(root, 'src', 'features.ts'), 'utf8'));
const nba = nbaOn ? (fromServer && (await api('/api/nba'))) || readFile('nba_snapshot.json', null) : null;
if (!nba) fs.rmSync(path.join(out, 'nba.json'), { force: true }); // no dejar una NBA antigua de otra publicación
const files = { 'snapshot.json': snapshot, 'changes.json': changes, 'history.json': history, 'status.json': status, ...(nba && !nba.error ? { 'nba.json': nba } : {}) };
for (const [n, d] of Object.entries(files)) fs.writeFileSync(path.join(out, n), JSON.stringify(d));

// ---------- 3) Control de secretos ----------
const env = fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '';
// Claves del .env (ordenador) y de las variables de entorno (secretos de GitHub Actions)
const secrets = [...new Set([
  ...[...env.matchAll(/^\s*([A-Z_]*KEY)\s*=\s*(\S+)\s*$/gm)].map((m) => m[2]),
  ...Object.entries(process.env).filter(([k]) => /_KEY$/.test(k)).map(([, v]) => (v ?? '').trim()),
])].filter((v) => v.length >= 12);
const leaks = [];
for (const f of fs.readdirSync(out)) {
  const txt = fs.readFileSync(path.join(out, f), 'utf8');
  for (const s of secrets) if (txt.includes(s)) leaks.push(`${f}: contiene una clave del .env`);
  if (/apiKey=(?!REDACTED)[A-Za-z0-9]{12,}/.test(txt) || /x-apisports-key|X-Auth-Token"\s*:\s*"[A-Za-z0-9]{12,}/.test(txt)) leaks.push(`${f}: contiene un patrón de clave`);
}
if (leaks.length) {
  fs.rmSync(out, { recursive: true, force: true });
  throw new Error(`ABORTADO, posible fuga de claves:\n${leaks.join('\n')}`);
}
const size = (f) => `${(fs.statSync(path.join(out, f)).size / 1024).toFixed(0)} KB`;
console.log(`Copia lista en publish/ (datos ${fromServer ? 'del servidor' : 'de server/data'}, generados ${snapshot.generatedAt}).`);
console.log(fs.readdirSync(out).map((f) => `  ${f} ${size(f)}`).join('\n'));
console.log(`Control de secretos: OK (${secrets.length} claves comprobadas, ninguna presente).`);

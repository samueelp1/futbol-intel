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
// Web pública (VITE_AUTO=1): título, descripción e icono propios
const publicSite = process.env.VITE_AUTO === '1';
const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#0b111a"/><g transform="translate(18.72 16) scale(.68)"><path fill="#fff" d="M0 0H30L46 25.8A26.64 26.64 0 0 0 63.87 45.37L61 50L92 100H62L46 74.2L30 100H0L31 50Z"/><circle cx="72" cy="19.5" r="19.5" fill="#2ee59d"/></g></svg>')}`;
const head = publicSite
  ? `<title>EquisDos · Pronósticos de fútbol explicados</title>
<meta name="description" content="Pronósticos de fútbol con probabilidades reales y explicados en lenguaje sencillo: la apuesta del día, combinadas, partidos y tu propio seguimiento. +18, juega con responsabilidad.">
<meta name="theme-color" content="#0f9d63">
<link rel="icon" href="${icon}">`
  : '<title>EquisDos</title>';
const page = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500&display=swap">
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

// Cifrado AES-256-GCM con clave derivada por PBKDF2: los parámetros tienen que coincidir con src/public/cifrado.ts
async function cifrar(datos, clave, sal) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(clave), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(sal), iterations: 600000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(datos))));
  return { v: 1, iv: Buffer.from(iv).toString('base64'), data: Buffer.from(data).toString('base64') };
}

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
// Web pública: datos ya calculados (los genera runOnce o «npm.cmd run public:data»). La instantánea completa se sigue
// publicando porque el ordenador la baja con «Abrir Football Intel.bat».
const pub = readFile('public.json', null);
if (publicSite && !pub) throw new Error('Falta server/data/public.json: ejecuta «npm.cmd run public:data» antes de publicar la web pública.');
// Acceso de pago: con CLIENTES_KEY, los pronósticos se publican cifrados (los abre src/public/acceso.ts) y no se publica
// nada más que permita verlos sin pagar. Sin CLIENTES_KEY, la web es abierta.
const clientesKey = publicSite ? (process.env.CLIENTES_KEY ?? '').trim() : '';
if (clientesKey && clientesKey.length < 24) throw new Error('CLIENTES_KEY tiene menos de 24 caracteres: no se publica nada.');
// El historial con importes y balance NO va en la web pública (decisión del usuario): solo en la copia privada
const files = clientesKey ? { 'public.json': await cifrar(pub, clientesKey, 'equisdos/web/v1') } : { 'snapshot.json': snapshot, 'changes.json': changes, ...(publicSite ? {} : { 'history.json': history }), 'status.json': status, ...(pub ? { 'public.json': pub } : {}), ...(nba && !nba.error ? { 'nba.json': nba } : {}) };
if (publicSite) fs.rmSync(path.join(out, 'history.json'), { force: true });
if (clientesKey) for (const n of ['snapshot.json', 'changes.json', 'status.json', 'nba.json']) fs.rmSync(path.join(out, n), { force: true });
if (publicSite) console.log(clientesKey ? 'Pronósticos: cifrados (web de pago).' : 'Pronósticos: abiertos.');
for (const [n, d] of Object.entries(files)) fs.writeFileSync(path.join(out, n), JSON.stringify(d));

// Seguimiento de la web: cifrado para la cuenta del administrador con su clave pública (la crea src/public/admin.ts)
fs.rmSync(path.join(out, 'admin.json'), { force: true });
const admin = publicSite ? readFile('admin.json', null) : null;
if (admin) {
  try {
    const url = process.env.CLAVE_ADMIN_URL || 'https://firestore.googleapis.com/v1/projects/football-intel-c1245/databases/(default)/documents/publico/clave';
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const pub = r.ok ? (await r.json()).fields?.publica?.stringValue : null;
    if (pub) {
      const curva = { name: 'ECDH', namedCurve: 'P-256' };
      const suya = await crypto.subtle.importKey('raw', Buffer.from(pub, 'base64'), curva, false, []);
      const par = await crypto.subtle.generateKey(curva, true, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: suya }, par.privateKey, 256);
      const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bits), 'AES-GCM', false, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(admin)));
      const b = (x) => Buffer.from(x).toString('base64');
      fs.writeFileSync(path.join(out, 'admin.json'), JSON.stringify({ v: 2, pub: b(await crypto.subtle.exportKey('raw', par.publicKey)), iv: b(iv), data: b(data) }));
    }
    console.log(pub ? 'Seguimiento del administrador: cifrado.' : 'Seguimiento del administrador: todavía sin clave, no se publica.');
  } catch (e) { console.log(`Seguimiento del administrador: no se publica (${e.message}).`); }
}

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

// Sube la web a https://equisdos.web.app (Firebase Hosting).
// Coge la página que ya ha publicado GitHub (lleva la configuración de las cuentas y ha pasado el control de claves) y
// sube solo esa página: los datos (public.json…) los lee el navegador de GitHub, que los renueva cada pocos minutos.
// Uso: npm run publicar:web            (la primera vez, antes: npx firebase-tools login)
//      npm run publicar:web -- --probar   (solo prepara la carpeta web-firebase, sin subir nada)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'web-firebase');
const r = await fetch(`https://samueelp1.github.io/futbol-intel/?v=${Date.now()}`, { cache: 'no-store' });
if (!r.ok) throw new Error(`La página de GitHub responde ${r.status}`);
let html = await r.text();
// Sin esto, la página buscaría los datos en Firebase, donde no están
if (!html.includes('samueelp1.github.io/futbol-intel/')) throw new Error('GitHub todavía tiene la versión anterior de la página. Espera a que publique la nueva y repite.');
html = html.replace('<link rel="icon"', '<link rel="canonical" href="https://equisdos.web.app/">\n<link rel="icon"');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.copyFileSync(path.join(root, 'scripts', 'correo', 'logo.png'), path.join(out, 'logo-correo.png')); // lo usan los correos de las cuentas
fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nAllow: /\n');
console.log(`Página preparada (${Math.round(html.length / 1024)} KB).`);
if (!process.argv.includes('--probar')) {
  const p = spawnSync('npx -y firebase-tools@15 deploy --only hosting --non-interactive', { cwd: root, stdio: 'inherit', shell: true });
  process.exit(p.status ?? 1);
}

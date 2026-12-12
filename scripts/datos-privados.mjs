// Web de pago: los pronósticos (history.json y dailyLog.json) no pueden estar a la vista en el repositorio, que es
// público. Con CLIENTES_KEY se guardan cifrados (*.json.enc); sin ella, todo sigue como siempre.
//   node scripts/datos-privados.mjs abrir    → descifra los .enc en server/data (antes de actualizar)
//   node scripts/datos-privados.mjs cerrar   → cifra los .json y los saca del repositorio (antes del commit)
// Si no se puede descifrar, se para con error: nunca se sigue con un histórico vacío.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.DATOS_DIR || path.join(root, 'server', 'data');
const FILES = ['history.json', 'dailyLog.json'];
const key = (process.env.CLIENTES_KEY ?? '').trim();
const modo = process.argv[2];
const ruta = (n) => path.join(dir, n);

let k;
const clave = () => (k ??= crypto.pbkdf2Sync(key, 'equisdos/datos/v1', 600000, 32, 'sha256'));
// Formato: 12 bytes de IV + 16 de control + datos (gzip + AES-256-GCM)
function cifrar(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave(), iv);
  const d = Buffer.concat([c.update(zlib.gzipSync(buf)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]);
}
function descifrar(b) {
  const d = crypto.createDecipheriv('aes-256-gcm', clave(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}

if (modo === 'abrir') {
  const cifrados = FILES.filter((n) => fs.existsSync(ruta(`${n}.enc`)));
  if (!cifrados.length) { console.log('Datos: sin cifrar.'); process.exit(0); }
  if (!key) { console.error('Los datos están cifrados y falta CLIENTES_KEY.'); process.exit(1); }
  for (const n of cifrados) {
    let txt;
    try { txt = descifrar(fs.readFileSync(ruta(`${n}.enc`))); JSON.parse(txt); } catch { console.error(`No se ha podido descifrar ${n}: ¿ha cambiado CLIENTES_KEY?`); process.exit(1); }
    fs.writeFileSync(ruta(n), txt);
  }
  console.log(`Datos: descifrados (${cifrados.join(', ')}).`);
} else if (modo === 'cerrar') {
  if (!key) { console.log('Datos: sin CLIENTES_KEY, se guardan abiertos.'); process.exit(0); }
  if (key.length < 24) { console.error('CLIENTES_KEY tiene menos de 24 caracteres.'); process.exit(1); }
  for (const n of FILES) {
    if (!fs.existsSync(ruta(n))) continue;
    const txt = fs.readFileSync(ruta(n));
    JSON.parse(txt); // no guardar nunca un archivo a medias
    let igual = false;
    try { igual = descifrar(fs.readFileSync(ruta(`${n}.enc`))).equals(txt); } catch { /* no existe todavía */ }
    if (!igual) {
      const enc = cifrar(txt);
      if (!descifrar(enc).equals(txt)) throw new Error(`El cifrado de ${n} no se puede deshacer.`);
      fs.writeFileSync(ruta(`${n}.enc`), enc);
    }
    if (!process.env.DATOS_DIR) {
      execFileSync('git', ['add', '-f', `server/data/${n}.enc`], { cwd: root });
      execFileSync('git', ['rm', '-q', '--cached', '--ignore-unmatch', `server/data/${n}`], { cwd: root });
    }
  }
  console.log('Datos: cifrados.');
} else {
  console.error('Uso: datos-privados.mjs abrir|cerrar');
  process.exit(1);
}

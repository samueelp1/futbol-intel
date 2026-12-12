// Aviso al móvil (app gratuita ntfy) cuando un cliente escribe en el chat de la web. Lo ejecuta GitHub en cada pasada.
// Lee de Firestore un único dato público: la hora del último mensaje de un cliente (ni quién ni qué ha escrito).
// El canal sale de CLIENTES_KEY, igual que en src/public/avisos.ts: no hay que guardar nada más.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const clave = (process.env.CLIENTES_KEY ?? '').trim();
if (!clave) { console.log('Avisos: sin CLIENTES_KEY.'); process.exit(0); }
const estado = process.env.AVISOS_ESTADO || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', '.cache', 'avisos.json');
const DOC = process.env.AVISOS_URL || 'https://firestore.googleapis.com/v1/projects/football-intel-c1245/databases/(default)/documents/publico/avisos';
const NTFY = process.env.NTFY_URL || 'https://ntfy.sh/';

const r = await fetch(DOC, { signal: AbortSignal.timeout(15000) });
if (r.status === 404) { console.log('Avisos: nadie ha escrito todavía.'); process.exit(0); }
if (!r.ok) throw new Error(`Firestore responde ${r.status}`);
const ultimo = Date.parse((await r.json()).fields?.ultimo?.timestampValue ?? '') || 0;
let visto = 0;
try { visto = JSON.parse(fs.readFileSync(estado, 'utf8')).visto ?? 0; } catch { visto = Date.now() - 2 * 3600e3; } // sin estado: solo lo reciente
if (ultimo <= visto) { console.log('Avisos: nada nuevo.'); process.exit(0); }
const canal = `equisdos-${crypto.createHash('sha256').update(`${clave}/avisos/v1`).digest('hex').slice(0, 24)}`;
const e = await fetch(NTFY, {
  method: 'POST', signal: AbortSignal.timeout(15000),
  body: JSON.stringify({ topic: canal, title: 'EquisDos', message: 'Un cliente te ha escrito. Toca para contestar.', click: 'https://equisdos.web.app/#/admin', tags: ['speech_balloon'], priority: 4 }),
});
if (!e.ok) throw new Error(`ntfy responde ${e.status}`); // no se marca como visto: se reintenta en la próxima pasada
fs.mkdirSync(path.dirname(estado), { recursive: true });
fs.writeFileSync(estado, JSON.stringify({ visto: ultimo }));
console.log('Avisos: enviado.');

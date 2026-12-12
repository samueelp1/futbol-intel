// Acceso de pago. Está APAGADO mientras no exista el secreto CLIENTES_KEY en GitHub: entonces public.json se publica
// abierto y la web la ve todo el mundo.
// Con CLIENTES_KEY, public.json se publica CIFRADO. La clave está en Firestore (acceso/web) y las reglas solo la
// entregan a las cuentas con acceso en vigor (las da el administrador en su ventana de Clientes).
import { derivar, descifrar, esCaja } from './cifrado';
import { enVigor, leerAcceso, leerClave } from './clientes';
import type { PublicData } from './data';

/** Precio durante la beta, en euros: un solo pago y acceso para siempre (en Clientes: «Ilimitado»). */
export const PRECIO = 5;
const SAL = 'equisdos/web/v1';

// En el dispositivo se recuerda la clave ya derivada y hasta cuándo vale, para abrir la web al momento
const STORE = 'fi.acceso';
interface Guardado { k: string; hasta: number | null }
function leer(): Guardado | null {
  try {
    const g = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Guardado | null;
    return g?.k && (g.hasta === null || g.hasta > Date.now()) ? g : null;
  } catch { return null; }
}
const olvidar = () => { try { localStorage.removeItem(STORE); } catch { /* sin almacenamiento */ } };

let comprobado = ''; // cuenta con el acceso ya confirmado en esta visita
/** Vuelve a preguntar a Firebase en la próxima carga. */
export const recomprobar = () => { comprobado = ''; };

/** Abre los datos. Devuelve null si son de pago y esta persona no tiene acceso. `uid`: '' si no ha entrado. */
export async function abrirDatos(raw: unknown, uid: string, admin: boolean): Promise<PublicData | null> {
  if (!esCaja(raw)) return raw as PublicData;
  const g = leer();
  if (!g) olvidar();
  if (g && (!uid || comprobado === uid)) {
    try { return await descifrar<PublicData>(raw, g.k); } catch { olvidar(); } // la clave ha cambiado
  }
  if (!uid) return null;
  let hasta: Date | null = null;
  let clave: string | null;
  try {
    if (!admin) {
      const a = await leerAcceso(uid);
      if (!a || !enVigor(a)) { olvidar(); return null; } // sin acceso, caducado o retirado
      hasta = a.hasta;
    }
    clave = await leerClave();
  } catch (e) {
    if (g) return descifrar<PublicData>(raw, g.k); // sin conexión con Firebase: vale lo que ya había
    throw e;
  }
  if (!clave) { olvidar(); return null; }
  try {
    const k = await derivar(clave, SAL);
    const data = await descifrar<PublicData>(raw, k);
    try { localStorage.setItem(STORE, JSON.stringify({ k, hasta: hasta && hasta.getTime() } satisfies Guardado)); } catch { /* se volverá a pedir */ }
    comprobado = uid;
    return data;
  } catch {
    olvidar();
    return null;
  }
}

/** Para el administrador: ¿está cerrada la web publicada, y con la misma clave que hay en Firebase? */
export async function estadoWeb(raw: unknown, clave: string | null): Promise<'abierta' | 'cerrada' | 'otra-clave'> {
  if (!esCaja(raw)) return 'abierta';
  try { await descifrar(raw, await derivar(clave ?? '', SAL)); return 'cerrada'; } catch { return 'otra-clave'; }
}

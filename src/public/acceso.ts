// Acceso de pago. Está APAGADO mientras no exista el secreto CLIENTES_KEY en GitHub: entonces public.json se publica
// abierto y la web la ve todo el mundo.
// Con CLIENTES_KEY, public.json se publica CIFRADO. La clave está en Firestore (acceso/web) y las reglas solo la
// entregan a cuentas con el correo confirmado que estén en la lista «clientes» (la lleva el administrador).
import { accessKey } from './cloud';
import { derivar, descifrar, esCaja } from './cifrado';
import type { PublicData } from './data';

/** Precio del acceso durante la beta, en euros (pago único). */
export const PRECIO = 5;
/** Enlace de pago (p. ej. un «Payment Link»). Vacío = el botón sale como «Muy pronto». */
export const PAGO_URL = '';

const STORE = 'fi.acceso';
const leer = () => { try { return localStorage.getItem(STORE); } catch { return null; } };
export const olvidarAcceso = () => { try { localStorage.removeItem(STORE); } catch { /* sin almacenamiento */ } };

/** Abre los datos. Devuelve null si son de pago y esta persona no tiene acceso. */
export async function abrirDatos(raw: unknown, dentro: boolean): Promise<PublicData | null> {
  if (!esCaja(raw)) return raw as PublicData;
  const guardada = leer();
  if (guardada) {
    try { return await descifrar<PublicData>(raw, guardada); } catch { olvidarAcceso(); } // la clave ha cambiado
  }
  if (!dentro) return null;
  const clave = await accessKey();
  if (!clave) return null;
  try {
    const k = await derivar(clave, 'equisdos/web/v1');
    const data = await descifrar<PublicData>(raw, k);
    try { localStorage.setItem(STORE, k); } catch { /* se volverá a pedir */ }
    return data;
  } catch {
    return null;
  }
}

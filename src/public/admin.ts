// Zona de administrador: el seguimiento de la web (importes y balance) se publica en admin.json CIFRADO con una clave
// que solo conoce el administrador (secreto ADMIN_KEY en GitHub). Aquí se descifra en su navegador.
import { derivar, descifrar, type Caja } from './cifrado';
import { dataUrl } from './origen';
import type { AdminData } from './data';

const STORE = 'fi.admin';
export const ADMIN_EVENT = 'fi-admin';

/** Clave guardada en este dispositivo (si la zona de administrador está abierta aquí). */
export const adminSaved = (): string | null => {
  try { return localStorage.getItem(STORE); } catch { return null; }
};

/** Descarga y descifra el seguimiento. Lanza 'sin-configurar', 'red' o 'clave'. */
async function load(key: string): Promise<AdminData> {
  let file: Caja;
  try {
    const r = await fetch(dataUrl('admin.json'), { cache: 'no-store' });
    if (r.status === 404) throw new Error('sin-configurar');
    if (!r.ok) throw new Error('red');
    file = await r.json();
  } catch (e) {
    throw (e as Error).message === 'sin-configurar' ? e : new Error('red');
  }
  try {
    return await descifrar<AdminData>(file, key);
  } catch {
    throw new Error('clave');
  }
}

export const reloadAdmin = () => load(adminSaved() ?? '');
export async function openAdmin(password: string): Promise<AdminData> {
  const key = await derivar(password, 'football-intel/admin/v1');
  const data = await load(key);
  try { localStorage.setItem(STORE, key); } catch { /* sin almacenamiento: solo dura esta visita */ }
  window.dispatchEvent(new Event(ADMIN_EVENT));
  return data;
}
export function closeAdmin() {
  try { localStorage.removeItem(STORE); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(ADMIN_EVENT));
}

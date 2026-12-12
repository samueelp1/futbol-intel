// Zona de administrador: el seguimiento de la web (importes y balance) se publica en admin.json CIFRADO con una clave
// que solo conoce el administrador (secreto ADMIN_KEY en GitHub). Aquí se descifra en su navegador.
// Los parámetros tienen que coincidir con scripts/export-static.mjs.
import { dataUrl } from './origen';
import type { AdminData } from './data';

const STORE = 'fi.admin';
export const ADMIN_EVENT = 'fi-admin';
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Clave guardada en este dispositivo (si la zona de administrador está abierta aquí). */
export const adminSaved = (): string | null => {
  try { return localStorage.getItem(STORE); } catch { return null; }
};

/** Clave AES derivada de la contraseña (es lo que se recuerda en el dispositivo, no la contraseña). */
async function derive(password: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password.trim()), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('football-intel/admin/v1'), iterations: 600000 }, base, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

/** Descarga y descifra el seguimiento. Lanza 'sin-configurar', 'red' o 'clave'. */
async function load(key: string): Promise<AdminData> {
  let file: { iv: string; data: string };
  try {
    const r = await fetch(dataUrl('admin.json'), { cache: 'no-store' });
    if (r.status === 404) throw new Error('sin-configurar');
    if (!r.ok) throw new Error('red');
    file = await r.json();
  } catch (e) {
    throw (e as Error).message === 'sin-configurar' ? e : new Error('red');
  }
  try {
    const k = await crypto.subtle.importKey('raw', b64(key), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(file.iv) }, k, b64(file.data));
    return JSON.parse(new TextDecoder().decode(plain)) as AdminData;
  } catch {
    throw new Error('clave');
  }
}

export const reloadAdmin = () => load(adminSaved() ?? '');
export async function openAdmin(password: string): Promise<AdminData> {
  const key = await derive(password);
  const data = await load(key);
  try { localStorage.setItem(STORE, key); } catch { /* sin almacenamiento: solo dura esta visita */ }
  window.dispatchEvent(new Event(ADMIN_EVENT));
  return data;
}
export function closeAdmin() {
  try { localStorage.removeItem(STORE); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(ADMIN_EVENT));
}

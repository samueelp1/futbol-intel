// Cifrado de los archivos que publica GitHub (AES-256-GCM, clave derivada de una contraseña con PBKDF2).
// Lo usan la zona de administrador (admin.json) y, si se activa el pago, los pronósticos (public.json).
// Los parámetros tienen que coincidir con scripts/export-static.mjs.
export interface Caja { v: number; iv: string; data: string }
export const esCaja = (x: unknown): x is Caja => !!x && typeof (x as Caja).iv === 'string' && typeof (x as Caja).data === 'string';
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Clave AES derivada de la contraseña (es lo que se recuerda en el dispositivo, no la contraseña). */
export async function derivar(password: string, sal: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password.trim()), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(sal), iterations: 600000 }, base, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

/** Lanza un error si la clave no es la buena. */
export async function descifrar<T>(caja: Caja, clave: string): Promise<T> {
  const k = await crypto.subtle.importKey('raw', b64(clave), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(caja.iv) }, k, b64(caja.data));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

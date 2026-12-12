// Seguimiento de la web (importes y balance): GitHub lo publica en admin.json cifrado para la cuenta del administrador.
// La primera vez que abre su zona se crea una pareja de claves: la pública va a Firestore (publico/clave) y con ella
// cifra scripts/export-static.mjs; la privada solo la puede leer su cuenta (acceso/admin). No hay que escribir nada.
import { fb } from './cloud';
import { dataUrl } from './origen';
import type { AdminData } from './data';

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aB64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const CURVA = { name: 'ECDH', namedCurve: 'P-256' };

export async function clavePrivada(): Promise<string> {
  const { fs, db } = await fb();
  const ref = fs.doc(db, 'acceso', 'admin');
  const s = await fs.getDoc(ref);
  if (s.exists()) return s.data().privada;
  const par = await crypto.subtle.generateKey(CURVA, true, ['deriveBits']);
  const privada = aB64(await crypto.subtle.exportKey('pkcs8', par.privateKey));
  const b = fs.writeBatch(db);
  b.set(ref, { privada });
  b.set(fs.doc(db, 'publico', 'clave'), { publica: aB64(await crypto.subtle.exportKey('raw', par.publicKey)) });
  await b.commit();
  return privada;
}

/** Descarga y descifra el seguimiento. Lanza 'espera' (aún no publicado para esta cuenta) o 'red'. */
export async function cargarSeguimiento(): Promise<AdminData> {
  let file: { v?: number; pub: string; iv: string; data: string };
  let privada: string;
  try {
    privada = await clavePrivada();
    const r = await fetch(dataUrl('admin.json'), { cache: 'no-store' });
    if (r.status === 404) throw new Error('espera');
    if (!r.ok) throw new Error('red');
    file = await r.json();
  } catch (e) {
    throw (e as Error).message === 'espera' ? e : new Error('red');
  }
  if (file.v !== 2) throw new Error('espera');
  try {
    const mia = await crypto.subtle.importKey('pkcs8', b64(privada), CURVA, false, ['deriveBits']);
    const suya = await crypto.subtle.importKey('raw', b64(file.pub), CURVA, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: suya }, mia, 256);
    const k = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bits), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(file.iv) }, k, b64(file.data));
    return JSON.parse(new TextDecoder().decode(plain)) as AdminData;
  } catch {
    throw new Error('espera');
  }
}

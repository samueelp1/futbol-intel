// Clientes de la web de pago (Cloud Firestore): altas, chat y accesos. Quién puede leer o escribir cada cosa lo
// deciden las reglas (firestore.rules), no este archivo.
import { fb, fbVivo, type Account } from './cloud';

/** Cuenta del administrador: la misma que en firestore.rules. Es un identificador, no una clave. */
const ADMIN_UID = '9i9OUrh7GFXQS3Btkt7tegYiE472';
export const esAdmin = (a: Account): boolean => a.status === 'in' && a.uid === ADMIN_UID;

export type Quien = 'cliente' | 'admin';
export interface Ficha { uid: string; correo: string; alta?: Date; ultimo?: Date; resumen?: string; de?: Quien }
export interface Acceso { plan: string; desde?: Date; hasta: Date | null }
export interface Mensaje { id: string; de: Quien; texto: string; fecha: Date }
export const MAX_TEXTO = 1000;

/* eslint-disable @typescript-eslint/no-explicit-any */
const fecha = (x: any): Date | undefined => (x?.toDate ? x.toDate() : undefined);
const ficha = (s: any): Ficha => { const d = s.data(); return { uid: s.id, correo: d.correo ?? '', alta: fecha(d.alta), ultimo: fecha(d.ultimo), resumen: d.resumen, de: d.de }; };
const mensajes = (r: any): Mensaje[] => r.docs.map((s: any) => { const d = s.data(); return { id: s.id, de: d.de, texto: d.texto, fecha: fecha(d.fecha) ?? new Date() }; }).reverse();
const acceso = (d: any): Acceso => ({ plan: String(d.plan ?? ''), desde: fecha(d.desde), hasta: d.hasta === null ? null : fecha(d.hasta) ?? new Date(0) });
const sinPermiso = (e: unknown) => (e as { code?: string }).code === 'permission-denied';

export const enVigor = (a: Acceso | null | undefined): boolean => !!a && (a.hasta === null || a.hasta.getTime() > Date.now());

/** Apunta la cuenta para que el administrador la vea. Solo escribe la primera vez. */
export async function registrar(uid: string, correo: string) {
  const { fs, db } = await fb();
  const ref = fs.doc(db, 'cuentas', uid);
  if (!(await fs.getDoc(ref)).exists()) await fs.setDoc(ref, { correo, alta: fs.serverTimestamp() });
}

export async function leerAcceso(uid: string): Promise<Acceso | null> {
  const { fs, db } = await fb();
  const s = await fs.getDoc(fs.doc(db, 'clientes', uid));
  return s.exists() ? acceso(s.data()) : null;
}
/** Clave de los pronósticos. null = no existe o esta cuenta no tiene acceso. */
export async function leerClave(): Promise<string | null> {
  const { fs, db } = await fb();
  try {
    const s = await fs.getDoc(fs.doc(db, 'acceso', 'web'));
    return (s.exists() && s.data().clave) || null;
  } catch (e) {
    if (sinPermiso(e)) return null;
    throw e;
  }
}

// ---------- Chat ----------
export async function leerFicha(uid: string): Promise<Ficha | null> {
  const { fs, db } = await fb();
  const s = await fs.getDoc(fs.doc(db, 'cuentas', uid));
  return s.exists() ? ficha(s) : null;
}
/** Los últimos 100 mensajes, del más antiguo al más nuevo. */
export async function leerMensajes(uid: string): Promise<Mensaje[]> {
  const { fs, db } = await fb();
  const r = await fs.getDocs(fs.query(fs.collection(db, 'cuentas', uid, 'mensajes'), fs.orderBy('fecha', 'desc'), fs.limit(100)));
  return mensajes(r);
}
/** Escucha en directo. `abrir` recibe Firestore y devuelve cómo dejar de escuchar; `falla` avisa de que hay que mirar cada rato. */
function escuchar(abrir: (v: { fs: any; db: any }, error: () => void) => () => void, falla: () => void): () => void {
  let fuera = false;
  let parar = () => {};
  const error = () => { if (!fuera) falla(); };
  fbVivo().then((v) => { if (!fuera) parar = abrir(v, error); }).catch(error);
  return () => { fuera = true; parar(); };
}
/** Los mensajes de una conversación, y otra vez cada vez que llega uno. */
export const escucharMensajes = (uid: string, llega: (m: Mensaje[]) => void, falla: () => void) =>
  escuchar(({ fs, db }, error) => fs.onSnapshot(fs.query(fs.collection(db, 'cuentas', uid, 'mensajes'), fs.orderBy('fecha', 'desc'), fs.limit(100)), (r: any) => llega(mensajes(r)), error), falla);
/** Avisa cuando se registra o escribe alguien (solo administrador). */
export const escucharCuentas = (cambio: () => void) =>
  escuchar(({ fs, db }, error) => fs.onSnapshot(fs.query(fs.collection(db, 'cuentas'), fs.orderBy('ultimo', 'desc'), fs.limit(1)), cambio, error), () => {});
export async function enviarMensaje(uid: string, correo: string, texto: string, de: Quien) {
  const t = texto.trim().slice(0, MAX_TEXTO);
  if (!t) return;
  if (de === 'cliente') await registrar(uid, correo);
  const { fs, db } = await fb();
  const cuenta = fs.doc(db, 'cuentas', uid);
  const b = fs.writeBatch(db);
  b.set(fs.doc(fs.collection(cuenta, 'mensajes')), { de, texto: t, fecha: fs.serverTimestamp() });
  b.update(cuenta, { ultimo: fs.serverTimestamp(), resumen: t.slice(0, 140), de });
  if (de === 'cliente') b.set(fs.doc(db, 'publico', 'avisos'), { ultimo: fs.serverTimestamp() }); // lo mira scripts/avisar.mjs
  await b.commit();
}
/** Al borrar la cuenta: fuera la ficha, el chat y el acceso. */
export async function borrarCliente(uid: string) {
  const { fs, db } = await fb();
  for (;;) {
    const r = await fs.getDocs(fs.query(fs.collection(db, 'cuentas', uid, 'mensajes'), fs.limit(200)));
    if (!r.docs.length) break;
    const b = fs.writeBatch(db);
    r.docs.forEach((s: any) => b.delete(s.ref));
    await b.commit();
  }
  await fs.deleteDoc(fs.doc(db, 'cuentas', uid));
  await fs.deleteDoc(fs.doc(db, 'clientes', uid));
}

// ---------- Solo administrador ----------
export async function listarClientes(): Promise<{ fichas: Ficha[]; accesos: Map<string, Acceso> }> {
  const { fs, db } = await fb();
  const [c, a] = await Promise.all([fs.getDocs(fs.collection(db, 'cuentas')), fs.getDocs(fs.collection(db, 'clientes'))]);
  return {
    fichas: c.docs.map(ficha).filter((f: Ficha) => f.uid !== ADMIN_UID),
    accesos: new Map(a.docs.map((s: any) => [s.id, acceso(s.data())])),
  };
}
/** Conversaciones en las que el último mensaje es del cliente. */
export async function sinResponder(): Promise<number> {
  const { fs, db } = await fb();
  return (await fs.getCount(fs.query(fs.collection(db, 'cuentas'), fs.where('de', '==', 'cliente')))).data().count;
}

export const PLANES = [
  { id: '1', texto: '1 mes', meses: 1 },
  { id: '3', texto: '3 meses', meses: 3 },
  { id: '12', texto: '12 meses', meses: 12 },
  { id: 'ilimitado', texto: 'Ilimitado', meses: null },
] as const;
export type Plan = (typeof PLANES)[number];

/** Hasta cuándo llegaría: si todavía tiene acceso, los meses se suman a lo que le queda. */
export function nuevaFecha(plan: Plan, actual: Acceso | null | undefined, ahora = new Date()): Date | null {
  if (plan.meses === null) return null;
  const desde = actual?.hasta && enVigor(actual) ? actual.hasta : ahora;
  const d = new Date(desde);
  const dia = d.getDate();
  d.setMonth(d.getMonth() + plan.meses);
  if (d.getDate() !== dia) d.setDate(0); // 31 de enero + 1 mes = último día de febrero
  return d;
}
export async function darAcceso(f: Ficha, plan: Plan, hasta: Date | null) {
  const { fs, db } = await fb();
  await fs.setDoc(fs.doc(db, 'clientes', f.uid), { correo: f.correo, plan: plan.id, desde: fs.serverTimestamp(), hasta: hasta && fs.Timestamp.fromDate(hasta) });
}
export async function quitarAcceso(uid: string) {
  const { fs, db } = await fb();
  await fs.deleteDoc(fs.doc(db, 'clientes', uid));
}
/** Crea la clave con la que se cifran los pronósticos. Hay que guardar la misma en GitHub (secreto CLIENTES_KEY). */
export async function crearClave(): Promise<string> {
  const { fs, db } = await fb();
  const clave = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(30)))).replace(/\+/g, '-').replace(/\//g, '_');
  await fs.setDoc(fs.doc(db, 'acceso', 'web'), { clave });
  return clave;
}

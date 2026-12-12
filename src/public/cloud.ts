// Cuentas con correo y contraseña (Firebase Authentication) y copia de «Mi seguimiento» en la cuenta (Cloud Firestore).
// - Firebase se descarga del CDN oficial de Google SOLO cuando hace falta (al abrir «Mi cuenta» o si ya se había
//   entrado en este dispositivo): quien solo mira los pronósticos no descarga nada extra.
// - La configuración web de Firebase llega al compilar (VITE_FIREBASE_CONFIG, secreto FIREBASE_WEB_CONFIG en GitHub).
//   No es una clave secreta: identifica el proyecto y viaja siempre en la página. Lo que protege los datos son las
//   reglas de seguridad (firestore.rules): cada usuario solo puede leer y escribir su propio documento.
// - Si no hay configuración, la web funciona igual que antes (solo en el navegador) y no se muestra nada de cuentas.
import { useEffect, useState } from 'react';
import { cleanPrefs, mergePrefs, readMyBets, readPrefs, replaceMyBets, setCloudHook, writePrefs, type MyBet, type Prefs } from './mine';

const VERSION = '13.4.0';
const CDN = `https://www.gstatic.com/firebasejs/${VERSION}`;
const FLAG = 'fi.cuenta'; // uid de la cuenta con la que se entró en este dispositivo
const DIRTY = 'fi.cuenta.pendiente'; // hay cambios locales sin subir

interface Cfg { apiKey: string; authDomain: string; projectId: string; appId: string }

/** Acepta el objeto `firebaseConfig` tal cual lo da la consola de Firebase (JSON o JavaScript). */
function parseCfg(raw: string | undefined): Cfg | null {
  if (!raw) return null;
  const get = (k: string) => new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`).exec(raw)?.[1];
  const c = { apiKey: get('apiKey'), authDomain: get('authDomain'), projectId: get('projectId'), appId: get('appId') };
  return c.apiKey && c.authDomain && c.projectId && c.appId ? (c as Cfg) : null;
}
const cfg = parseCfg(import.meta.env.VITE_FIREBASE_CONFIG as string | undefined);
export const cloudEnabled = !!cfg;
/** ¿Este dispositivo tiene una sesión iniciada que aún no ha terminado de traer los datos de la cuenta? */
export const cloudPending = (a: Account) => {
  try {
    return cloudEnabled && !!localStorage.getItem(FLAG) && !(a.status === 'in' && !a.syncing && !a.error);
  } catch {
    return false;
  }
};

export type Account =
  | { status: 'off' } // sin cuentas (no configurado) o aún sin cargar
  | { status: 'loading' }
  | { status: 'out' }
  | { status: 'in'; uid: string; email: string; verified: boolean; syncing: boolean; lastSync?: string; error?: string };

let state: Account = { status: 'off' };
const subs = new Set<(a: Account) => void>();
function set(a: Account) {
  state = a;
  subs.forEach((f) => f(a));
}
export function useAccount(): Account {
  const [a, setA] = useState(state);
  useEffect(() => {
    subs.add(setA);
    setA(state);
    return () => { subs.delete(setA); };
  }, []);
  return a;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type FB = { au: any; fs: any; auth: any; db: any };
let fbP: Promise<FB> | null = null;

/** Descarga e inicia Firebase (una sola vez). */
export function startCloud(): Promise<FB> | null {
  if (!cfg) return null;
  if (!fbP) {
    if (state.status === 'off') set({ status: 'loading' });
    fbP = Promise.all([
      import(/* @vite-ignore */ `${CDN}/firebase-app.js`),
      import(/* @vite-ignore */ `${CDN}/firebase-auth.js`),
      import(/* @vite-ignore */ `${CDN}/firebase-firestore-lite.js`),
    ]).then(([app, au, fs]) => {
      const a = app.initializeApp(cfg);
      const auth = au.getAuth(a);
      auth.languageCode = 'es'; // correos de verificación y de contraseña en español
      const fb: FB = { au, fs, auth, db: fs.getFirestore(a) };
      au.onAuthStateChanged(auth, (u: any) => {
        if (!u) {
          setCloudHook(null);
          set({ status: 'out' });
          return;
        }
        set({ status: 'in', uid: u.uid, email: u.email ?? '', verified: !!u.emailVerified, syncing: true });
        setCloudHook((list) => schedulePush(fb, list));
        firstSync(fb, u.uid).catch(() => {});
      });
      return fb;
    });
    fbP.catch(() => {
      fbP = null;
      set({ status: 'off' });
    });
  }
  return fbP;
}

/** Al abrir la web: si ya se había entrado en este dispositivo, se reconecta solo. */
export function initCloud() {
  if (!cfg) return;
  try {
    if (localStorage.getItem(FLAG)) startCloud();
  } catch { /* sin almacenamiento */ }
  // Al volver a la pestaña, trae lo que se haya apuntado desde otro dispositivo
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.status === 'in' && fbP) fbP.then((fb) => pull(fb, state.status === 'in' ? state.uid : '')).catch(() => {});
  });
}

// ---------- Sincronización ----------
const docRef = (fb: FB, uid: string) => fb.fs.doc(fb.db, 'usuarios', uid);
const setIn = (patch: Partial<Extract<Account, { status: 'in' }>>) => { if (state.status === 'in') set({ ...state, ...patch }); };

/** Une dos listas: misma apuesta → la editada más tarde. */
function merge(a: MyBet[], b: MyBet[]): MyBet[] {
  const m = new Map<string, MyBet>();
  for (const x of [...a, ...b]) {
    const p = m.get(x.key);
    if (!p || (x.editedAt ?? x.addedAt) > (p.editedAt ?? p.addedAt)) m.set(x.key, x);
  }
  return [...m.values()];
}

async function fetchRemote(fb: FB, uid: string): Promise<{ list: MyBet[]; prefs?: Prefs }> {
  const snap = await fb.fs.getDoc(docRef(fb, uid));
  const v = snap.exists() ? snap.data() : null;
  return { list: Array.isArray(v?.apuestas) ? (v.apuestas as MyBet[]) : [], prefs: v?.ajustes ? cleanPrefs(v.ajustes) : undefined };
}
/** Ajustes de este dispositivo y de la cuenta, unidos; y la lista sin las apuestas que el usuario quitó. */
function applyPrefs(remote: Prefs | undefined, list: MyBet[]): MyBet[] {
  const p = remote ? mergePrefs(readPrefs(), remote) : readPrefs();
  // Con cambios locales sin subir, lo que hay en este dispositivo manda sobre las «quitadas» de la cuenta
  if (localStorage.getItem(DIRTY) === '1') { const mine = new Set(readMyBets().map((m) => m.key)); p.skip = p.skip.filter((k) => !mine.has(k)); }
  if (remote) writePrefs(p, true);
  return list.filter((m) => !p.skip.includes(m.key));
}

async function push(fb: FB, list: MyBet[]) {
  if (state.status !== 'in') return;
  const uid = state.uid;
  try {
    setIn({ syncing: true });
    // Firestore no admite «undefined»: se limpia la lista con JSON
    const doc = { apuestas: JSON.parse(JSON.stringify(list)), actualizado: new Date().toISOString() };
    try {
      await fb.fs.setDoc(docRef(fb, uid), { ...doc, ajustes: JSON.parse(JSON.stringify(readPrefs())) });
    } catch (e) {
      // Reglas de Firestore antiguas (sin «ajustes»): las apuestas se guardan igual; los ajustes, solo en este dispositivo
      if ((e as { code?: string }).code !== 'permission-denied') throw e;
      await fb.fs.setDoc(docRef(fb, uid), doc);
    }
    localStorage.removeItem(DIRTY);
    setIn({ syncing: false, lastSync: new Date().toISOString(), error: undefined });
  } catch {
    setIn({ syncing: false, error: 'No se han podido guardar los cambios en tu cuenta. Se reintentará.' });
  }
}
let timer: ReturnType<typeof setTimeout> | undefined;
function schedulePush(fb: FB, list: MyBet[]) {
  try { localStorage.setItem(DIRTY, '1'); } catch { /* */ }
  clearTimeout(timer);
  timer = setTimeout(() => push(fb, list), 700);
}

/** Primera sincronización al entrar: en un dispositivo nuevo se unen las apuestas locales con las de la cuenta. */
async function firstSync(fb: FB, uid: string) {
  try {
    const remote = await fetchRemote(fb, uid);
    const local = readMyBets();
    const known = localStorage.getItem(FLAG) === uid;
    const dirty = localStorage.getItem(DIRTY) === '1';
    localStorage.setItem(FLAG, uid);
    if (!known || dirty) {
      const all = applyPrefs(remote.prefs, merge(remote.list, local));
      replaceMyBets(all);
      if (dirty || JSON.stringify(all) !== JSON.stringify(remote.list) || (readPrefs().editedAt ?? '') !== (remote.prefs?.editedAt ?? '')) await push(fb, all);
      else setIn({ syncing: false, lastSync: new Date().toISOString() });
    } else {
      replaceMyBets(applyPrefs(remote.prefs, remote.list)); // en este dispositivo ya se había entrado: manda la cuenta
      setIn({ syncing: false, lastSync: new Date().toISOString() });
    }
  } catch {
    setIn({ syncing: false, error: 'No se han podido traer tus apuestas de la cuenta. Revisa la conexión.' });
  }
}

async function pull(fb: FB, uid: string) {
  if (!uid || localStorage.getItem(DIRTY) === '1') return;
  try {
    const remote = await fetchRemote(fb, uid);
    replaceMyBets(applyPrefs(remote.prefs, remote.list));
    setIn({ lastSync: new Date().toISOString(), error: undefined });
  } catch { /* se reintenta en la próxima visita */ }
}

// ---------- Acciones de la cuenta ----------
const MSG: Record<string, string> = {
  'auth/invalid-email': 'Ese correo no es válido.',
  'auth/missing-email': 'Escribe tu correo.',
  'auth/email-already-in-use': 'Ya hay una cuenta con ese correo. Prueba a entrar o a recuperar la contraseña.',
  'auth/weak-password': 'La contraseña es demasiado débil: usa al menos 8 caracteres.',
  'auth/password-does-not-meet-requirements': 'La contraseña no cumple los requisitos: usa al menos 8 caracteres.',
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/invalid-login-credentials': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'Correo o contraseña incorrectos.',
  'auth/missing-password': 'Escribe la contraseña.',
  'auth/too-many-requests': 'Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.',
  'auth/network-request-failed': 'Sin conexión. Comprueba internet y vuelve a probar.',
  'auth/user-disabled': 'Esta cuenta está desactivada.',
  'permission-denied': 'Esta cuenta no tiene permiso para hacer eso.',
  'auth/operation-not-allowed': 'Las cuentas con correo y contraseña no están activadas todavía.',
};
export const errText = (e: unknown) => MSG[(e as { code?: string })?.code ?? ''] ?? 'No se ha podido completar. Inténtalo de nuevo en un momento.';
export const needsRecentLogin = (e: unknown) => (e as { code?: string })?.code === 'auth/requires-recent-login';

/** Firebase ya iniciado (lo usa también clientes.ts). */
export async function fb() {
  const p = startCloud();
  if (!p) throw new Error('sin cuentas');
  return p;
}

// Programa de Google que envía los correos con el diseño de EquisDos (scripts/correo). Si falla, los envía Firebase.
const CORREO_URL = 'https://script.google.com/macros/s/AKfycbxqwA6lQL1nJV4_7ylWeQkgzl3Q_e4TEU2uZRegAlJF1m0Dm28JHMF0-HAEQRhRGenUgg/exec';
/** true si ha salido el correo con nuestro diseño; si no, hay que usar el de Firebase. */
async function correoPropio(datos: { tipo: string; token?: string; correo?: string; uid?: string }): Promise<boolean> {
  if (!CORREO_URL) return false;
  let r: { ok?: boolean; espera?: boolean };
  try {
    r = await (await fetch(CORREO_URL, { method: 'POST', body: JSON.stringify(datos), signal: AbortSignal.timeout(20000) })).json();
  } catch {
    return false;
  }
  if (r.espera) throw { code: 'auth/too-many-requests' };
  return !!r.ok;
}
/** Correo a un cliente cuando el administrador le contesta o le da acceso. Devuelve false si no ha salido. */
export async function avisarCliente(uid: string, tipo: 'RESPUESTA' | 'ACCESO'): Promise<boolean> {
  try {
    const u = (await fb()).auth.currentUser;
    return !!u && await correoPropio({ tipo, uid, token: await u.getIdToken() });
  } catch (e) {
    return (e as { code?: string }).code === 'auth/too-many-requests'; // ya se le avisó hace un momento
  }
}
async function verificar(f: FB, u: any) {
  if (!(await correoPropio({ tipo: 'VERIFY_EMAIL', token: await u.getIdToken() }))) await f.au.sendEmailVerification(u);
}

let vivoP: Promise<{ fs: any; db: any }> | null = null;
/** Firestore completo, con escucha en directo. Pesa más que el normal: solo se descarga al abrir un chat. */
export function fbVivo() {
  vivoP ??= Promise.all([fb(), import(/* @vite-ignore */ `${CDN}/firebase-firestore.js`)]).then(([f, fs]) => ({ fs, db: fs.getFirestore(f.auth.app) }));
  vivoP.catch(() => { vivoP = null; });
  return vivoP;
}

export async function signUp(email: string, password: string) {
  const f = await fb();
  const cred = await f.au.createUserWithEmailAndPassword(f.auth, email.trim(), password);
  verificar(f, cred.user).catch(() => {});
}
export async function signIn(email: string, password: string) {
  const f = await fb();
  await f.au.signInWithEmailAndPassword(f.auth, email.trim(), password);
}
export async function resetPassword(email: string) {
  const f = await fb();
  if (!(await correoPropio({ tipo: 'PASSWORD_RESET', correo: email.trim() }))) await f.au.sendPasswordResetEmail(f.auth, email.trim());
}
export async function resendVerification() {
  const f = await fb();
  if (f.auth.currentUser) await verificar(f, f.auth.currentUser);
}
/** Recarga el usuario (p. ej. tras verificar el correo en otra pestaña). */
export async function refreshUser() {
  const f = await fb();
  const u = f.auth.currentUser;
  if (!u) return;
  await u.reload();
  setIn({ verified: !!u.emailVerified });
}

/** Cerrar sesión: las apuestas siguen en la cuenta y se quitan de este dispositivo (puede ser compartido). */
export async function signOut() {
  const f = await fb();
  clearTimeout(timer);
  if (localStorage.getItem(DIRTY) === '1') await push(f, readMyBets());
  setCloudHook(null);
  localStorage.removeItem('fi.acceso'); // antes de salir: al cambiar la cuenta se vuelven a abrir los datos
  await f.au.signOut(f.auth);
  localStorage.removeItem(FLAG);
  localStorage.removeItem(DIRTY);
  writePrefs(cleanPrefs({}), true);
  replaceMyBets([]);
}

/** Borra la cuenta y todos sus datos. Se pide la contraseña (Firebase exige haber entrado hace poco para borrar). */
export async function deleteAccount(password: string, antes: (uid: string) => Promise<void>) {
  const f = await fb();
  const u = f.auth.currentUser;
  if (!u) return;
  await f.au.reauthenticateWithCredential(u, f.au.EmailAuthProvider.credential(u.email, password));
  clearTimeout(timer);
  setCloudHook(null);
  const backup = readMyBets();
  await antes(u.uid); // ficha, chat y acceso
  await f.fs.deleteDoc(docRef(f, u.uid));
  localStorage.removeItem('fi.acceso');
  try {
    await f.au.deleteUser(u);
  } catch (e) {
    // No se pudo borrar el usuario: se vuelven a dejar sus apuestas en la cuenta
    setCloudHook((list) => schedulePush(f, list));
    await push(f, backup);
    throw e;
  }
  localStorage.removeItem(FLAG);
  localStorage.removeItem(DIRTY);
  writePrefs(cleanPrefs({}), true);
  replaceMyBets([]);
}

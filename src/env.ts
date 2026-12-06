// Modo de solo lectura: copia estática publicada como Artifact privado (sin servidor ni claves).
// Lee la última instantánea exportada (snapshot.json, changes.json, history.json, status.json).
export const READ_ONLY = import.meta.env.VITE_STATIC === '1';
/** Página publicada por GitHub Actions: se actualiza sola cada ~15 min. */
export const AUTO_PAGE = import.meta.env.VITE_AUTO === '1';
export const READ_ONLY_MSG = 'Esta es una copia de solo lectura. Para actualizar datos o registrar apuestas, usa la app en tu ordenador (npm.cmd run dev).';

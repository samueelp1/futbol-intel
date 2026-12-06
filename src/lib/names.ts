// Cruce de nombres de jugadores entre fuentes ("B. Saka" ↔ "Bukayo Saka" ↔ "Saka").
// Regla: mismo apellido (última palabra) y, si ambos traen nombre, misma inicial. Un nombre de una sola palabra
// solo coincide con el apellido del otro (evita confundir "Gabriel" con "Gabriel Martinelli").

const toks = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((t) => t.length > 0);

export function samePlayerName(a: string, b: string): boolean {
  const x = toks(a), y = toks(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  const lx = x[x.length - 1], ly = y[y.length - 1];
  if (x.length === 1) return x[0] === ly;
  if (y.length === 1) return y[0] === lx;
  return lx === ly && x[0][0] === y[0][0];
}

/** ¿Coincide un nombre con alguno de los nombres conocidos de un jugador? */
export const matchesPlayer = (name: string, p: { name: string; aliases?: string[] }) =>
  samePlayerName(name, p.name) || (p.aliases ?? []).some((al) => samePlayerName(name, al));

// Formatos en español para la web pública.
export const odds = (x: number) => x.toFixed(2).replace('.', ',');
/** Título de una apuesta sin el «≈» con el que se guarda («Combinada cuota ≈5» → «Combinada cuota 5»). */
export const limpio = (t: string) => t.replace(/≈/g, '');
export const pct = (p: number) => `${Math.round(p * 100)} %`;
export const eur = (x: number, sign = false) => `${sign && x > 0 ? '+' : ''}${x.toFixed(2).replace('.', ',').replace(/,00$/, '')} €`;

/** Probabilidad en palabras: «6 de cada 10 veces» o «1 de cada 8 veces». */
export function oneIn(p: number): string {
  if (p >= 0.95) return 'casi siempre';
  if (p >= 0.25) return `${Math.round(p * 10)} de cada 10 veces`;
  return `1 de cada ${Math.max(2, Math.round(1 / Math.max(p, 0.001)))} veces`;
}

export const time = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
export const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
export function dayTitle(day: string, today: string): string {
  const d = new Date(`${day}T12:00:00`);
  const t = new Date(`${today}T12:00:00`);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400e3);
  const long = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  if (diff === 0) return `Hoy, ${long}`;
  if (diff === 1) return `Mañana, ${long}`;
  if (diff === -1) return `Ayer, ${long}`;
  return long.charAt(0).toUpperCase() + long.slice(1);
}
export function ago(iso: string, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'ahora mismo';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
export const initials = (name: string) => name.replace(/\b(FC|CF|SC|AC|SSC|AS|RC|CD|UD|SD|RCD|SK|FK|KV|PAE)\b/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// Avisos al móvil con ntfy. El canal tiene que calcularse igual que en scripts/avisar.mjs.
export async function canalAvisos(clave: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${clave.trim()}/avisos/v1`));
  return `equisdos-${[...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)}`;
}
export async function avisoDePrueba(canal: string) {
  const r = await fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify({ topic: canal, title: 'EquisDos', message: 'Aviso de prueba: funciona.', click: 'https://equisdos.web.app/#/admin' }) });
  if (!r.ok) throw new Error(String(r.status));
}

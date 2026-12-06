// Alineaciones en dos medios campos verticales, uno por equipo: el portero abajo, junto a su portería, y los
// delanteros arriba. Cada jugador es un círculo con su dorsal (o iniciales) y su apellido debajo, colocado según
// la casilla que da API-Football ("fila:columna") o, si no la hay (XI pegado a mano), según el sistema de juego.
import type { Dataset, Fixture, Lineup } from '../types';

interface Dot { name: string; label: string; x: number; y: number }

const W = 400, H = 430;

/** Filas del sistema: "4-2-3-1" → [1, 4, 2, 3, 1] (la primera es el portero). */
function rowsOf(formation: string | undefined, n: number): number[] {
  const f = (formation ?? '').split('-').map(Number).filter((x) => x > 0);
  if (f.length && f.reduce((a, b) => a + b, 0) === n - 1) return [1, ...f];
  return n === 11 ? [1, 4, 4, 2] : [1, n - 1];
}

function surname(full: string) {
  const parts = full.replace(/\./g, '. ').split(/\s+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? full;
  return last.length > 11 ? `${last.slice(0, 10)}…` : last;
}
const initials = (full: string) => full.split(/\s+/).filter((w) => w.length > 1).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function layout(lu: Lineup, ds: Dataset): Dot[] {
  const name = (x: string) => ds.players.find((p) => p.id === x)?.name ?? x;
  const raw = lu.players?.length ? lu.players : lu.starters.map((s) => ({ name: name(s) } as { name: string; number?: number; grid?: string }));
  if (!raw.length) return [];
  let cells: { row: number; col: number; rowsTotal: number; inRow: number }[];
  if (raw.every((p) => p.grid && /^\d+:\d+$/.test(p.grid))) {
    const g = raw.map((p) => p.grid!.split(':').map(Number));
    const rowsTotal = Math.max(...g.map(([r]) => r));
    cells = g.map(([r, c]) => ({ row: r, col: c, rowsTotal, inRow: g.filter(([rr]) => rr === r).length }));
  } else {
    const rows = rowsOf(lu.formation, raw.length);
    cells = [];
    rows.forEach((count, ri) => { for (let c = 1; c <= count; c++) cells.push({ row: ri + 1, col: c, rowsTotal: rows.length, inRow: count }); });
    cells = cells.slice(0, raw.length);
  }
  return raw.map((p, i) => {
    const c = cells[i] ?? { row: 1, col: 1, rowsTotal: 1, inRow: 1 };
    // Fila 1 (portero) abajo; la última (delanteros) arriba
    const t = c.rowsTotal > 1 ? (c.row - 1) / (c.rowsTotal - 1) : 0;
    const y = H - 52 - t * (H - 120);
    const x = W - (W * c.col) / (c.inRow + 1);
    return { name: p.name, label: p.number ? String(p.number) : initials(p.name), x, y };
  });
}

export function Pitch({ fx, ds }: { fx: Fixture; ds: Dataset }) {
  const home = fx.lineups?.home, away = fx.lineups?.away;
  const show = (lu?: Lineup) => !!lu && lu.status !== 'sin_datos' && (lu.players?.length ?? lu.starters.length) >= 7;
  if (!show(home) && !show(away)) return null;
  const doubt = new Set(ds.availability.filter((a) => a.status === 'duda' || a.status === 'muy_probable').map((a) => a.playerName));
  const sides = [['home', home, '#2ee59d', ds.teams[fx.homeId]], ['away', away, '#3fa7ff', ds.teams[fx.awayId]]] as const;
  return (
    <div>
      {/* Mismas dos columnas que las listas de debajo: cada campo, centrado sobre la de su equipo */}
      <div className="grid g2">
        {sides.map(([side, lu, color, team]) => (
          !show(lu) ? <div key={side} className="small muted" style={{ alignSelf: 'center', textAlign: 'center' }}>{team?.name}: XI aún sin publicar</div> :
          <figure key={side} style={{ margin: '0 auto', width: '100%', maxWidth: 260, minWidth: 0 }}>
            <figcaption className="row spread small" style={{ marginBottom: 4 }}>
              <b><span className="comp-dot" style={{ background: color }} /> {team?.short ?? team?.name}</b>
              <span className="mono muted">{lu!.formation ?? ''}</span>
            </figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Alineación de ${team?.name}`} style={{ width: '100%', height: 'auto', display: 'block', borderRadius: 8 }}>
              {/* Medio campo: la línea central arriba y la portería propia abajo */}
              <rect width={W} height={H} fill="#1f6b3a" />
              {Array.from({ length: 6 }, (_, i) => <rect key={i} x="0" y={i * 80} width={W} height="40" fill="#237541" />)}
              <g fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="2.5">
                <rect x="10" y="10" width={W - 20} height={H - 20} />
                <path d={`M ${W / 2 - 55} 10 A 55 55 0 0 0 ${W / 2 + 55} 10`} />
                <rect x={W / 2 - 110} y={H - 10 - 95} width="220" height="95" />
                <rect x={W / 2 - 48} y={H - 10 - 34} width="96" height="34" />
                <path d={`M ${W / 2 - 45} ${H - 105} A 50 50 0 0 1 ${W / 2 + 45} ${H - 105}`} />
              </g>
              {layout(lu!, ds).map((d) => (
                <g key={d.name + d.x + d.y} transform={`translate(${d.x} ${d.y})`}>
                  <circle r="21" fill={color} stroke="#0b1016" strokeWidth="2.5" />
                  <text textAnchor="middle" dy="7" fontSize="19" fontWeight="700" fill="#05150e" fontFamily="Inter, system-ui, sans-serif">{d.label}</text>
                  {doubt.has(d.name) && <circle cx="16" cy="-16" r="7" fill="#ffd166" stroke="#0b1016" strokeWidth="2"><title>Estaba en duda</title></circle>}
                  <rect x="-48" y="24" width="96" height="22" rx="6" fill="rgba(11,16,22,.75)" />
                  <text textAnchor="middle" y="40" fontSize="15" fill="#fff" fontFamily="Inter, system-ui, sans-serif">{surname(d.name)}<title>{d.name}</title></text>
                </g>
              ))}
            </svg>
          </figure>
        ))}
      </div>
      <div className="tiny muted" style={{ textAlign: 'center', marginTop: 6 }}><span className="comp-dot" style={{ background: '#ffd166' }} /> estaba en duda · portero abajo, delanteros arriba</div>
    </div>
  );
}

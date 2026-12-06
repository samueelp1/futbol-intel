// Últimos 5 enfrentamientos directos entre los dos equipos de un partido (football-data.org, todas las competiciones).
import { useEffect, useState } from 'react';
import { getH2H, type H2HMatch } from '../api/client';
import { READ_ONLY } from '../env';
import type { Fixture, Team } from '../types';
import { Card, fmtDateTime } from './ui';

export function H2HCard({ fx, home, away, live }: { fx: Fixture; home: Team; away: Team; live: boolean }) {
  const [data, setData] = useState<{ matches: H2HMatch[]; fetchedAt: string } | null>(null);
  const [err, setErr] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setData(null);
    setErr(undefined);
    if (!live || READ_ONLY) return;
    setLoading(true);
    getH2H(fx.id).then(setData).catch((e: Error) => setErr(e.message)).finally(() => setLoading(false));
  }, [fx.id, live]);

  // Resultado desde el punto de vista del equipo local del partido que se analiza
  // Los nombres vienen de la misma fuente que el calendario (football-data.org): coinciden exactamente
  const isHome = (name: string) => name === home.name || (name !== away.name && name.includes(home.short));
  const rows = (data?.matches ?? []).map((m) => {
    const homeWasHome = isHome(m.home);
    const gf = homeWasHome ? m.hg : m.ag, ga = homeWasHome ? m.ag : m.hg;
    return { ...m, gf, ga, res: gf > ga ? 'W' : gf === ga ? 'D' : 'L' } as H2HMatch & { gf: number; ga: number; res: 'W' | 'D' | 'L' };
  });
  const w = rows.filter((r) => r.res === 'W').length, d = rows.filter((r) => r.res === 'D').length, l = rows.filter((r) => r.res === 'L').length;
  const goals = rows.reduce((a, r) => a + r.hg + r.ag, 0);
  const btts = rows.filter((r) => r.hg > 0 && r.ag > 0).length;
  const o25 = rows.filter((r) => r.hg + r.ag > 2).length;

  return (
    <Card title="Últimos 5 enfrentamientos" right={data ? <span className="tiny muted">football-data.org · consultado {fmtDateTime(data.fetchedAt)}</span> : undefined}>
      {!live ? <div className="small muted">Disponible con datos reales (modo «En vivo»).</div>
        : READ_ONLY ? <div className="small muted">Solo disponible en la app de tu ordenador.</div>
        : loading ? <div className="small muted">Cargando enfrentamientos…</div>
        : err ? <div className="small" style={{ color: 'var(--warn)' }}>No se pudieron cargar: {err}</div>
        : !rows.length ? <div className="small muted">No hay enfrentamientos previos registrados entre estos equipos.</div>
        : (
          <>
            <div className="row small" style={{ marginBottom: 10, gap: 14 }}>
              <span><b>{home.short}</b>: <span className="pos">{w}V</span> · {d}E · <span className="neg">{l}D</span></span>
              <span>Goles por partido: <b className="mono">{(goals / rows.length).toFixed(1)}</b></span>
              <span>Ambos marcan: <b className="mono">{btts}/{rows.length}</b></span>
              <span>Más de 2.5: <b className="mono">{o25}/{rows.length}</b></span>
            </div>
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>Fecha</th><th>Competición</th><th>Local</th><th className="num">Resultado</th><th>Visitante</th><th className="num">Descanso</th><th>{home.short}</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.date + r.home}>
                      <td className="mono small">{new Date(r.date).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                      <td className="small">{r.competition}</td>
                      <td style={{ fontWeight: r.hg > r.ag ? 600 : undefined }}>{r.home}</td>
                      <td className="num mono"><b>{r.hg} - {r.ag}</b></td>
                      <td style={{ fontWeight: r.ag > r.hg ? 600 : undefined }}>{r.away}</td>
                      <td className="num mono small muted">{r.htHg !== undefined ? `${r.htHg}-${r.htAg}` : '—'}</td>
                      <td><span className={`form-chip f${r.res}`}>{r.res === 'W' ? 'V' : r.res === 'D' ? 'E' : 'D'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="tiny muted" style={{ marginTop: 6 }}>Incluye todas las competiciones y temporadas anteriores. Es un dato de contexto: el modelo no lo usa para calcular probabilidades (pocos partidos y plantillas que cambian).</div>
          </>
        )}
    </Card>
  );
}

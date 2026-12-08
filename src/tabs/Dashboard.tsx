import { useMemo } from 'react';
import { ChangeList } from '../components/refresh';
import { MatchCard } from '../components/shared';
import { AvailBadge, Card, CompBadge, ConfBadge, FormChips, Kpi, isSameDay } from '../components/ui';
import { buildCombo, COMBO_DEFS, comboDays } from '../lib/combos';
import { rateTeam } from '../lib/model';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { useApp } from '../state/store';
import { COMPETITIONS, COMPETITION_IDS } from '../types';

export function Dashboard() {
  const { ds, analysis, fixtures, selectionsFiltered, comp, setComp, nav, openSelection, changes, status, autoRefresh } = useApp();
  const upcoming = fixtures.filter((f) => f.status !== 'finalizado');
  const today = upcoming.filter((f) => isSameDay(f.kickoff));
  const next = upcoming.filter((f) => !isSameDay(f.kickoff)).slice(0, 8);
  const top5 = useMemo(() => selectionsFiltered.filter((s) => s.recommended).sort((a, b) => (b.ev ?? 0) * (b.confidenceScore / 100) - (a.ev ?? 0) * (a.confidenceScore / 100)).slice(0, 5), [selectionsFiltered]);
  const forms = useMemo(() => {
    if (!ds || !analysis) return [];
    const ids = new Set(upcoming.flatMap((f) => [f.homeId, f.awayId]));
    return [...ids].map((id) => ({ t: ds.teams[id], r: rateTeam(ds.teams[id], analysis.regression, analysis.leagueAvg[ds.teams[id].leagueId]) })).filter((x) => x.t && x.r.n >= 5);
  }, [ds, analysis, upcoming]);
  const best = [...forms].sort((a, b) => b.r.form5.pts - a.r.form5.pts || b.r.form5.gf - b.r.form5.ga - (a.r.form5.gf - a.r.form5.ga)).slice(0, 5);
  const worst = [...forms].sort((a, b) => a.r.form5.pts - b.r.form5.pts).slice(0, 5);
  const featured = useMemo(() => {
    if (!ds) return [];
    const ids = new Set(upcoming.flatMap((f) => [f.homeId, f.awayId]));
    return ds.players.filter((p) => ids.has(p.teamId) && p.position !== 'GK' && p.minutes >= 450)
      .map((p) => ({ p, ga90: ((p.xg ?? p.goals) + (p.xa ?? p.assists)) / (p.minutes / 90) }))
      .sort((a, b) => b.ga90 - a.ga90).slice(0, 6);
  }, [ds, upcoming]);
  const injuries = useMemo(() => (ds ? ds.availability.filter((a) => a.type !== 'recuperado' && (comp === 'ALL' || upcoming.some((f) => f.competition === comp && (f.homeId === a.teamId || f.awayId === a.teamId)))).sort((a, b) => b.impactAttack + b.impactDefence - (a.impactAttack + a.impactDefence)).slice(0, 6) : []), [ds, comp, upcoming]);
  const markets = useMemo(() => {
    const g = new Map<string, { n: number; ev: number; rec: number }>();
    for (const s of selectionsFiltered.filter((x) => x.isValue && isSameDay(x.kickoff) || x.isValue && new Date(x.kickoff).getTime() - Date.now() < 3 * 86400e3)) {
      const cur = g.get(s.group) ?? { n: 0, ev: 0, rec: 0 };
      cur.n++; cur.ev += s.ev ?? 0; if (s.recommended) cur.rec++;
      g.set(s.group, cur);
    }
    return [...g.entries()].map(([k, v]) => ({ k, ...v, avg: v.ev / v.n })).sort((a, b) => b.rec - a.rec || b.avg - a.avg);
  }, [selectionsFiltered]);
  const comboDay = useMemo(() => comboDays(selectionsFiltered)[0], [selectionsFiltered]);
  const combos = useMemo(() => COMBO_DEFS.map((d) => buildCombo(selectionsFiltered, d, 'probabilidad', 0, Date.now(), comboDay)), [selectionsFiltered, comboDay]);
  if (!ds) return null;
  const counts = COMPETITION_IDS.map((c) => ({ c, n: ds.fixtures.filter((f) => f.competition === c && f.status !== 'finalizado').length }));
  const recCount = selectionsFiltered.filter((s) => s.recommended).length;
  const discCount = selectionsFiltered.filter((s) => s.isValue && !s.recommended).length;

  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Dashboard</h1><div className="muted small">Resumen del día y próximos días · {comp === 'ALL' ? 'todas las competiciones' : COMPETITIONS[comp].name}</div></div>
      </div>
      <div className="grid g4">
        <Kpi label="Partidos hoy" value={today.length} sub={`${upcoming.length} próximos en total`} />
        <Kpi label="Value bets recomendadas" value={recCount} sub={`${discCount} con valor pero descartadas`} />
        <Kpi label="Bajas/dudas registradas" value={ds.availability.filter((a) => a.type !== 'recuperado').length} sub={ds.coverage.injuries ? 'Fuente de lesiones conectada' : 'Sin fuente de lesiones'} />
        <Kpi label="Cuotas cargadas" value={ds.odds.length} sub={ds.coverage.odds ? 'Fuente de cuotas conectada' : 'Sin fuente de cuotas'} />
      </div>

      <Card title="Competiciones disponibles">
        <div className="row">
          <button className={`btn sm ${comp === 'ALL' ? 'primary' : ''}`} onClick={() => setComp('ALL')}>Todas</button>
          {counts.map(({ c, n }) => (
            <button key={c} className={`btn sm ${comp === c ? 'primary' : ''}`} onClick={() => setComp(c)}>
              <span className="comp-dot" style={{ background: COMPETITIONS[c].color }} /> {COMPETITIONS[c].name} <span className="muted">({n})</span>
            </button>
          ))}
        </div>
      </Card>

      {ds.mode === 'live' && (
        <Card title="Cambios recientes" right={<span className="tiny muted">{autoRefresh ? `Auto activa${status?.scheduler.watchingLineups.length ? ` · vigilando XI de ${status.scheduler.watchingLineups.length} partido(s)` : ''}${status?.scheduler.lastAction ? ` · última: ${status.scheduler.lastAction}` : ''}` : status?.scheduler.cloud ? 'Auto en GitHub (cada 15 min)' : 'Auto desactivada'}</span>}>
          <ChangeList items={changes.filter((c) => comp === 'ALL' || !c.fixtureId || ds.fixtures.find((f) => f.id === c.fixtureId)?.competition === comp)} max={8}
            empty="Aún no hay cambios: se detectan comparando cada actualización con la anterior (cuotas que se mueven ≥ 5 %, bajas nuevas, XI confirmados, horarios y value bets nuevas)." />
        </Card>
      )}

      <Card title="Resumen ejecutivo: 5 oportunidades más interesantes" right={<button className="btn sm" onClick={() => nav('value')}>Ver todas →</button>}>
        {top5.length ? (
          <div className="stack" style={{ gap: 8 }}>
            {top5.map((s, i) => (
              <div key={s.fixtureId + s.id} className="row spread" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8, cursor: 'pointer' }} onClick={() => openSelection(s)}>
                <div className="row" style={{ minWidth: 0 }}>
                  <span className="mono muted">{i + 1}</span>
                  <CompBadge c={s.competition} />
                  <div style={{ minWidth: 0 }}>
                    <b>{s.label}</b> <span className="muted small">· {s.market}</span>
                    <div className="small muted">{s.fixtureLabel} — {s.pros[0]?.text ?? s.rationaleStat.slice(0, 90)}</div>
                  </div>
                </div>
                <div className="row">
                  <span className="mono">@{fmtOdds(s.odds)}</span>
                  <span className="mono small">p {fmtPct(s.estimated)}</span>
                  <span className="mono pos">{fmtSignedPct(s.ev)}</span>
                  <ConfBadge c={s.confidence} score={s.confidenceScore} />
                </div>
              </div>
            ))}
            <div className="tiny muted">Ordenadas por valor esperado ponderado por confianza. Pulsa una fila para ver el análisis completo y el control de calidad.</div>
          </div>
        ) : <div className="muted">No hay selecciones que superen los criterios de valor y confianza. Es preferible no apostar a forzar recomendaciones.</div>}
      </Card>

      <div className="grid g2">
        <Card title={`Partidos de hoy (${today.length})`}>
          {today.length ? <div className="grid gauto">{today.map((f) => <MatchCard key={f.id} fx={f} />)}</div> : <div className="muted">No hay partidos hoy en la selección actual.</div>}
        </Card>
        <Card title="Próximos encuentros" right={<button className="btn sm" onClick={() => nav('partidos')}>Calendario →</button>}>
          {next.length ? <div className="grid gauto">{next.slice(0, 4).map((f) => <MatchCard key={f.id} fx={f} />)}</div> : <div className="muted">Sin próximos partidos cargados.</div>}
        </Card>
      </div>

      <div className="grid g3">
        <Card title="Mejor forma (últimos 5)">
          {best.map(({ t, r }) => <div key={t.id} className="row spread" style={{ padding: '4px 0' }}><span>{t.name}</span><span className="row gap-s"><FormChips f={r.form5} /><span className="mono small">{r.form5.pts} pts</span></span></div>)}
        </Card>
        <Card title="Peor forma (últimos 5)">
          {worst.map(({ t, r }) => <div key={t.id} className="row spread" style={{ padding: '4px 0' }}><span>{t.name}</span><span className="row gap-s"><FormChips f={r.form5} /><span className="mono small">{r.form5.pts} pts</span></span></div>)}
        </Card>
        <Card title="Jugadores destacados" right={<button className="btn sm" onClick={() => nav('jugadores')}>→</button>}>
          {featured.length ? featured.map(({ p, ga90 }) => (
            <div key={p.id} className="row spread" style={{ padding: '4px 0', cursor: 'pointer' }} onClick={() => nav(`jugadores?p=${p.id}`)}>
              <span>{p.name} <span className="muted small">· {ds.teams[p.teamId]?.short}</span></span>
              <span className="mono small" title="(xG + xA) por 90 minutos">{ga90.toFixed(2)} {p.xg !== undefined ? 'xG+xA' : 'G+A'}/90</span>
            </div>
          )) : <div className="muted small">Sin estadísticas de jugadores conectadas.</div>}
        </Card>
      </div>

      <div className="grid g2">
        <Card title="Lesiones y ausencias importantes" right={<button className="btn sm" onClick={() => nav('lesiones')}>→</button>}>
          {injuries.length ? injuries.map((a) => (
            <div key={a.id} className="row spread" style={{ padding: '5px 0', borderBottom: '1px solid var(--line)' }}>
              <div><b>{a.playerName}</b> <span className="muted small">· {ds.teams[a.teamId]?.name}</span><div className="small muted">{a.detail}</div></div>
              <AvailBadge s={a.status} />
            </div>
          )) : <div className="muted small">{ds.coverage.injuries ? 'Sin ausencias relevantes registradas.' : 'Fuente de lesiones no conectada.'}</div>}
        </Card>
        <Card title="Mejores mercados (próximos 3 días)">
          {markets.length ? (
            <table><thead><tr><th>Tipo de mercado</th><th className="num">Con valor</th><th className="num">Recomendadas</th><th className="num">VE medio</th></tr></thead>
              <tbody>{markets.map((m) => <tr key={m.k}><td style={{ textTransform: 'capitalize' }}>{m.k}</td><td className="num mono">{m.n}</td><td className="num mono">{m.rec}</td><td className="num mono pos">{fmtSignedPct(m.avg)}</td></tr>)}</tbody></table>
          ) : <div className="muted small">Ningún mercado con valor detectado.</div>}
        </Card>
      </div>

      <Card title={`Combinadas propuestas (mayor probabilidad${comboDay ? `, partidos del ${new Date(`${comboDay}T12:00:00`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })}` : ""})`} right={<button className="btn sm" onClick={() => nav('combinadas')}>Constructor →</button>}>
        <div className="grid g4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
          {combos.map((c) => (
            <div key={c.def.key} className="kpi">
              <div className="l">{c.def.label} · objetivo {c.def.target}</div>
              {c.noProposalReason ? <div className="small muted" style={{ marginTop: 6 }}>Sin propuesta sólida</div> : (
                <>
                  <div className="v">@{c.totalOdds.toFixed(2)}</div>
                  <div className="small muted">{c.legs.length} selecciones · p {fmtPct(c.jointProb)}</div>
                  <ConfBadge c={c.confidence} />
                </>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { READ_ONLY, READ_ONLY_MSG } from '../env';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Ago, ChangeList } from '../components/refresh';
import { H2HCard } from '../components/H2H';
import { LineupPanel, LineupStatusLine } from '../components/LineupPanel';
import { Pitch } from '../components/Pitch';
import { MatchCard } from '../components/shared';
import { Card, CompareRow, CompBadge, Crest, FormChips, Pending, Seg, SourceLine, fmtDateTime, fmtDay } from '../components/ui';
import { rateTeam, type FormSummary, type MatchModel, type TeamRating } from '../lib/model';
import { fmtPct } from '../lib/odds';
import { useApp } from '../state/store';
import type { Fixture, Team } from '../types';

export function Matches() {
  const { route } = useApp();
  const id = route.path[1];
  return id ? <MatchDetail id={decodeURIComponent(id)} /> : <MatchList />;
}

function MatchList() {
  const { fixtures, ds, route } = useApp();
  const [show, setShow] = useState<'proximos' | 'finalizados'>('proximos');
  const [team, setTeam] = useState(route.query.get('team') ?? '');
  const list = fixtures.filter((f) => (show === 'proximos' ? f.status !== 'finalizado' : f.status === 'finalizado') && (!team || f.homeId === team || f.awayId === team));
  const byDay = useMemo(() => {
    const m = new Map<string, Fixture[]>();
    for (const f of list) m.set(f.kickoff.slice(0, 10), [...(m.get(f.kickoff.slice(0, 10)) ?? []), f]);
    return [...m.entries()];
  }, [list]);
  if (!ds) return null;
  const teamsInFx = [...new Set(fixtures.flatMap((f) => [f.homeId, f.awayId]))].map((id) => ds.teams[id]).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="stack">
      <div className="row spread">
        <div><h1>Partidos y análisis de equipos</h1><div className="muted small">Calendario por competición. Pulsa un partido para ver su análisis completo.</div></div>
        <div className="row">
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Filtrar por equipo">
            <option value="">Todos los equipos</option>
            {teamsInFx.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <Seg value={show} onChange={setShow} options={[{ v: 'proximos', l: 'Próximos' }, { v: 'finalizados', l: 'Finalizados' }]} />
        </div>
      </div>
      {byDay.length ? byDay.map(([day, fxs]) => (
        <div key={day}>
          <h4 style={{ margin: '6px 0 10px', textTransform: 'capitalize' }}>{fmtDay(fxs[0].kickoff)} · {fxs.length} partido{fxs.length > 1 ? 's' : ''}</h4>
          <div className="grid gauto">{fxs.map((f) => <MatchCard key={f.id} fx={f} />)}</div>
        </div>
      )) : <Card><div className="muted">No hay partidos con estos filtros.</div></Card>}
    </div>
  );
}

const f2 = (x?: number) => (x === undefined ? '—' : x.toFixed(2));

function FormTable({ team, r, n }: { team: Team; r: TeamRating; n: 5 | 10 }) {
  const f: FormSummary = n === 5 ? r.form5 : r.form10;
  const recs = team.recent.slice(0, n);
  return (
    <div>
      <div className="row spread" style={{ marginBottom: 8 }}>
        <b><Crest team={team} /> {team.name}</b>
        <FormChips f={f} />
      </div>
      <div className="grid g3" style={{ gap: 8, marginBottom: 8 }}>
        <div className="kpi"><div className="l">V-E-D</div><div className="v" style={{ fontSize: 18 }}>{f.w}-{f.d}-{f.l}</div></div>
        <div className="kpi"><div className="l">Goles</div><div className="v" style={{ fontSize: 18 }}>{f.gf}:{f.ga}</div></div>
        <div className="kpi"><div className="l">xG / xGA</div><div className="v" style={{ fontSize: 18 }}>{f.xg !== undefined ? `${f.xg.toFixed(1)}:${(f.xga ?? 0).toFixed(1)}` : '—'}</div><div className="tiny muted">{f.xg !== undefined ? `Dif. ${(f.xg - (f.xga ?? 0)).toFixed(1)}` : 'xG no disponible'}</div></div>
      </div>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Local: {r.homeSplit.w}-{r.homeSplit.d}-{r.homeSplit.l} ({r.homeSplit.gf}:{r.homeSplit.ga}) · Visitante: {r.awaySplit.w}-{r.awaySplit.d}-{r.awaySplit.l} ({r.awaySplit.gf}:{r.awaySplit.ga}) · Racha: {r.streak || '—'}
        {r.avgOpponentRank !== undefined && <> · Posición media de rivales: {r.avgOpponentRank.toFixed(1)}</>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Fecha</th><th>Rival</th><th className="num">Res.</th><th className="num">xG</th><th className="num">xGA</th><th className="num">Tiros</th></tr></thead>
          <tbody>
            {recs.map((m, i) => (
              <tr key={i}>
                <td className="mono small">{m.date.slice(5)}</td>
                <td>{m.home ? 'vs' : '@'} {m.opponentName}{m.opponentRank ? <span className="muted tiny"> ({m.opponentRank}º)</span> : ''}</td>
                <td className={`num mono ${m.gf > m.ga ? 'pos' : m.gf < m.ga ? 'neg' : ''}`}>{m.gf}-{m.ga}</td>
                <td className="num mono">{f2(m.xg)}</td><td className="num mono">{f2(m.xga)}</td><td className="num mono">{m.shots ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ModelCard({ m }: { m: MatchModel }) {
  const { ds } = useApp();
  if (!ds) return null;
  const ht = ds.teams[m.fixture.homeId], at = ds.teams[m.fixture.awayId];
  const dist = m.mc.totalDist.map((p, i) => ({ g: i === 11 ? '11+' : String(i), p: +(p * 100).toFixed(1) }));
  const max = Math.max(...m.matrix.slice(0, 6).flatMap((r) => r.slice(0, 6)));
  return (
    <Card title="Modelo predictivo del partido">
      <div className="grid g2">
        <div className="stack">
          <table>
            <thead><tr><th></th><th className="num">{ht.short}</th><th className="num">Empate</th><th className="num">{at.short}</th></tr></thead>
            <tbody>
              <tr><td>Poisson + Dixon-Coles</td><td className="num mono">{fmtPct(m.probs.H)}</td><td className="num mono">{fmtPct(m.probs.D)}</td><td className="num mono">{fmtPct(m.probs.A)}</td></tr>
              <tr><td>Monte Carlo ({m.mc.sims.toLocaleString('es-ES')} sim.)</td><td className="num mono">{fmtPct(m.mc.pH)}</td><td className="num mono">{fmtPct(m.mc.pD)}</td><td className="num mono">{fmtPct(m.mc.pA)}</td></tr>
            </tbody>
          </table>
          <div className="small">
            <b>Goles esperados (λ):</b> <span className="mono">{m.lambdaH.toFixed(2)} – {m.lambdaA.toFixed(2)}</span> <span className="muted">(base {m.baseLambdaH.toFixed(2)} – {m.baseLambdaA.toFixed(2)} antes de ajustes)</span><br />
            <b>Goles totales:</b> media {m.mc.meanGoals.toFixed(2)}, intervalo 90 % [{m.mc.goals90[0]}, {m.mc.goals90[1]}] · Over 2.5 {fmtPct(m.mc.over25)} · Ambos marcan {fmtPct(m.mc.btts)}
          </div>
          <div>
            <h4>Ajustes contextuales aplicados</h4>
            {m.adjustments.length ? (
              <ul className="clean small">{m.adjustments.map((a, i) => <li key={i}>{a.side === 'home' ? ht.short : at.short} · {a.target} ×{a.factor.toFixed(3)} — {a.reason}</li>)}</ul>
            ) : <div className="small muted">Sin ajustes (no hay bajas ni factores de calendario relevantes).</div>}
          </div>
          {m.notes.map((n, i) => <div key={i} className="banner info small">{n}</div>)}
        </div>
        <div className="stack">
          <div>
            <h4>Marcadores más probables (Monte Carlo)</h4>
            <div className="row">{m.mc.topScores.map((s) => <span key={s.score} className="badge b-neutral mono">{s.score} · {fmtPct(s.p)}</span>)}</div>
          </div>
          <div>
            <h4>Matriz de marcadores (Poisson, %)</h4>
            <div className="tbl-wrap">
              <table className="heat">
                <thead><tr><th>{ht.short} \ {at.short}</th>{[0, 1, 2, 3, 4, 5].map((j) => <th key={j}>{j}</th>)}</tr></thead>
                <tbody>{[0, 1, 2, 3, 4, 5].map((i) => (
                  <tr key={i}><th>{i}</th>{[0, 1, 2, 3, 4, 5].map((j) => {
                    const p = m.matrix[i][j];
                    const c = i > j ? '46,229,157' : i === j ? '139,155,171' : '63,167,255';
                    return <td key={j} style={{ background: `rgba(${c},${(p / max) * 0.75})` }}>{(p * 100).toFixed(1)}</td>;
                  })}</tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          <div style={{ height: 170 }}>
            <h4>Distribución de goles totales (MC)</h4>
            <ResponsiveContainer width="100%" height="88%">
              <BarChart data={dist}><CartesianGrid stroke="#233140" vertical={false} /><XAxis dataKey="g" stroke="#8b9bab" fontSize={11} /><YAxis stroke="#8b9bab" fontSize={11} unit="%" width={36} /><Tooltip formatter={(v: number) => `${v}%`} /><Bar dataKey="p" fill="#3fa7ff" radius={[3, 3, 0, 0]} /></BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </Card>
  );
}

function MatchDetail({ id }: { id: string }) {
  const { ds, analysis, nav, refresh, loading, refreshing, changes, autoRefresh } = useApp();
  const [n, setN] = useState<5 | 10>(5);
  const fx = ds?.fixtures.find((f) => f.id === id);
  if (!ds || !fx || !analysis) return <Card><div className="muted">Partido no encontrado. <a href="#/partidos">Volver al calendario</a></div></Card>;
  const ht = ds.teams[fx.homeId], at = ds.teams[fx.awayId];
  const m = analysis.models[fx.id];
  const rh = m?.home ?? rateTeam(ht, analysis.regression, analysis.leagueAvg[ht.leagueId]);
  const ra = m?.away ?? rateTeam(at, analysis.regression, analysis.leagueAvg[at.leagueId]);
  const xgTrend = Array.from({ length: Math.max(ht.recent.length, at.recent.length) }, (_, i) => ({
    p: `-${i + 1}`, [ht.short]: ht.recent[i]?.xg ?? ht.recent[i]?.gf, [at.short]: at.recent[i]?.xg ?? at.recent[i]?.gf,
  })).reverse();
  const norm = (x: number | undefined, lo: number, hi: number) => (x === undefined ? 0 : Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100)));
  const radar = [
    { k: 'Ataque', [ht.short]: norm(rh.attackIdx, 0.5, 1.6), [at.short]: norm(ra.attackIdx, 0.5, 1.6) },
    { k: 'Defensa', [ht.short]: norm(2 - rh.defenceIdx, 0.4, 1.5), [at.short]: norm(2 - ra.defenceIdx, 0.4, 1.5) },
    { k: 'Forma', [ht.short]: norm(rh.form5.pts, 0, 15), [at.short]: norm(ra.form5.pts, 0, 15) },
    { k: 'Posesión', [ht.short]: norm(rh.possession, 30, 70), [at.short]: norm(ra.possession, 30, 70) },
    { k: 'Tiros', [ht.short]: norm(rh.shots, 6, 20), [at.short]: norm(ra.shots, 6, 20) },
    { k: 'Córneres', [ht.short]: norm(rh.cornersFor, 2, 8), [at.short]: norm(ra.cornersFor, 2, 8) },
  ];
  const isLive = ds.mode === 'live';
  const minsToKick = (new Date(fx.kickoff).getTime() - Date.now()) / 60e3;
  const lineupCheckable = minsToKick <= 180 && minsToKick > -120;
  const oddsAt = ds.odds.filter((o) => o.fixtureId === fx.id).map((o) => o.fetchedAt).sort().pop();
  const fxChanges = changes.filter((c) => c.fixtureId === fx.id);
  const hasAdv = rh.shots !== undefined;
  const ctxRow = (t: Team, rest?: number, load?: number) => (
    <div className="stack" style={{ gap: 6 }}>
      <b><Crest team={t} /> {t.name}</b>
      <div className="small">Clasificación: {t.rank ? <b>{t.rank}º</b> : '—'}{t.points !== undefined && <> · {t.points} pts en {t.played} PJ</>}{t.goalDiff !== undefined && <> · DG {t.goalDiff > 0 ? '+' : ''}{t.goalDiff}</>}</div>
      <div className="small">Objetivo: {t.objective ?? '—'}</div>
      <div className="small">Entrenador: {t.coach ?? t.tactics?.coach ?? <span className="muted">sin dato</span>}{t.coachChangeRecent && <span className="badge b-baja" style={{ marginLeft: 6 }}>Cambio reciente</span>}</div>
      <div className="small">Descanso: {rest !== undefined ? `${rest} días` : '—'} · Partidos en 21 días: {load ?? '—'}</div>
      <div className="small">Competiciones: {t.competitions.map((c) => <CompBadge key={c} c={c} />)}</div>
      {t.context.length ? <ul className="clean small">{t.context.map((c, i) => <li key={i}>{c}</li>)}</ul> : <span className="small muted">Sin notas de contexto.</span>}
    </div>
  );
  return (
    <div className="stack">
      <div><a href="#/partidos" className="small">← Calendario</a></div>
      <Card>
        <div className="row spread">
          <div className="row gap-s"><CompBadge c={fx.competition} /><span className="small muted">{fx.stage}</span><span className="small muted">· {fmtDateTime(fx.kickoff)}</span>{fx.venue && <span className="small muted">· {fx.venue}</span>}</div>
          <div className="row gap-s">
            <button className="btn sm" onClick={() => nav(`mercados?fx=${fx.id}`)}>Mercados</button>
            <button className="btn sm" onClick={() => nav(`tactica?fx=${fx.id}`)}>Táctica</button>
            <button className="btn sm" onClick={() => nav(`lesiones?fx=${fx.id}`)}>Lesiones y XI</button>
          </div>
        </div>
        <div className="teams" style={{ margin: '14px 0', fontSize: 20 }}>
          <span className="t"><Crest team={ht} size={34} /> {ht.name}</span>
          <span className="mono muted">{fx.score ? `${fx.score.home} - ${fx.score.away}` : 'vs'}</span>
          <span className="t r">{at.name} <Crest team={at} size={34} /></span>
        </div>
        <div className="row spread small">
          <div className="row">
            <span>📋 Análisis inicial: <b>{fmtDateTime(fx.updates.inicial)}</b></span>
            <span>🔎 Revisión previa: <b>{fmtDateTime(fx.updates.previa)}</b></span>
            <span>🧾 Revisión de alineaciones: <b>{fmtDateTime(fx.updates.alineaciones)}</b></span>
          </div>
          <div className="row gap-s">
            <button className="btn sm" disabled={READ_ONLY || !isLive || loading || !!refreshing || fx.status === 'finalizado'} onClick={() => refresh({ sources: ['lesiones', 'cuotas', 'partidos'], fixtureId: fx.id, label: 'Revisión previa del partido…' })}
              title={isLive ? 'Vuelve a consultar lesiones, horario y cuotas de esta competición, y recalcula' : 'En modo demo no hay fuentes reales que consultar'}>🔎 Revisión previa</button>
            <button className="btn sm" disabled={READ_ONLY || !isLive || loading || !!refreshing || fx.status === 'finalizado' || !lineupCheckable} onClick={() => refresh({ sources: ['alineaciones'], fixtureId: fx.id, label: 'Consultando alineaciones…' })}
              title={!isLive ? 'En modo demo no hay fuentes reales que consultar' : lineupCheckable ? 'Consulta las alineaciones oficiales (si ya se publicaron) y recalcula' : 'Las alineaciones se publican ~1 h antes; se pueden consultar desde 3 h antes del inicio'}>🧾 Revisar alineaciones</button>
          </div>
        </div>
        <div className="tiny muted" style={{ marginTop: 6 }}>
          {READ_ONLY ? <>Copia de solo lectura: las revisiones se hacen desde la app en tu ordenador. Cuotas de este partido: {oddsAt ? <Ago iso={oddsAt} /> : 'sin descargar'}.</> : !isLive
            ? 'Las revisiones solo consultan fuentes reales en modo «En vivo».'
            : <>Cuotas de este partido: {oddsAt ? <Ago iso={oddsAt} /> : 'sin descargar'}.{' '}
                {autoRefresh ? `Actualización automática activa: el XI se consulta cada 5 min desde 75 min antes del inicio.` : 'Actualización automática desactivada: usa estos botones o «Actualizar».'}</>}
        </div>
        <div style={{ marginTop: 6 }}>{fx.sources.map((s, i) => <div key={i}><SourceLine s={s} /></div>)}</div>
      </Card>

      {isLive && (
        <Card title={`Cambios detectados en este partido (${fxChanges.length})`}>
          <ChangeList items={fxChanges} max={8} empty="Sin cambios desde que la app empezó a seguir este partido (cuotas, bajas, XI y horario se comparan en cada actualización)." />
        </Card>
      )}

      {m ? <ModelCard m={m} /> : <Card><div className="muted">No hay modelo para este partido (finalizado o sin datos suficientes).</div></Card>}

      {isLive && fx.status !== 'finalizado' && (
        <Card title="Alineaciones" right={<LineupStatusLine fx={fx} />}>
          <div style={{ marginBottom: 12 }}><Pitch fx={fx} ds={ds} /></div>
          <div className="grid g2"><LineupPanel fx={fx} side="home" /><LineupPanel fx={fx} side="away" /></div>
        </Card>
      )}

      <H2HCard fx={fx} home={ht} away={at} live={isLive} />

      <Card title="Forma reciente" right={<Seg value={String(n) as '5' | '10'} onChange={(v) => setN(Number(v) as 5 | 10)} options={[{ v: '5', l: 'Últimos 5' }, { v: '10', l: 'Últimos 10' }]} />}>
        <div className="grid g2"><FormTable team={ht} r={rh} n={n} /><FormTable team={at} r={ra} n={n} /></div>
      </Card>

      <div className="grid g2">
        <Card title="Comparativa estadística (media por partido, últimos 10)">
          <div className="row spread small" style={{ marginBottom: 6 }}><b style={{ color: 'var(--accent)' }}>{ht.short}</b><b style={{ color: 'var(--accent2)' }}>{at.short}</b></div>
          <CompareRow label="Goles a favor" h={rh.goalsFor} a={ra.goalsFor} />
          <CompareRow label="Goles en contra" h={rh.goalsAgainst} a={ra.goalsAgainst} higherIsBetter={false} />
          <CompareRow label="xG" h={rh.xgFor} a={ra.xgFor} />
          <CompareRow label="xGA" h={rh.xgAgainst} a={ra.xgAgainst} higherIsBetter={false} />
          <CompareRow label="Dif. xG" h={rh.xgFor !== undefined ? rh.xgFor - (rh.xgAgainst ?? 0) : undefined} a={ra.xgFor !== undefined ? ra.xgFor - (ra.xgAgainst ?? 0) : undefined} />
          <CompareRow label="Eficiencia (G−xG)" h={rh.finishingDelta} a={ra.finishingDelta} />
          <CompareRow label="Tiros" h={rh.shots} a={ra.shots} fmt={(x) => x.toFixed(1)} />
          <CompareRow label="Tiros a puerta" h={rh.sot} a={ra.sot} fmt={(x) => x.toFixed(1)} />
          <CompareRow label="Grandes ocasiones" h={rh.bigChances} a={ra.bigChances} fmt={(x) => x.toFixed(1)} />
          <CompareRow label="Posesión %" h={rh.possession} a={ra.possession} fmt={(x) => x.toFixed(0)} />
          <CompareRow label="Córneres" h={rh.cornersFor} a={ra.cornersFor} fmt={(x) => x.toFixed(1)} />
          <CompareRow label="Faltas" h={rh.fouls} a={ra.fouls} fmt={(x) => x.toFixed(1)} higherIsBetter={false} />
          <CompareRow label="Amarillas" h={rh.yellow} a={ra.yellow} fmt={(x) => x.toFixed(1)} higherIsBetter={false} />
          <CompareRow label="Ambos marcan %" h={rh.bttsRate * 100} a={ra.bttsRate * 100} fmt={(x) => x.toFixed(0)} />
          <CompareRow label="Over 2.5 %" h={rh.over25Rate * 100} a={ra.over25Rate * 100} fmt={(x) => x.toFixed(0)} />
          <CompareRow label="Porterías a cero %" h={rh.cleanSheetRate * 100} a={ra.cleanSheetRate * 100} fmt={(x) => x.toFixed(0)} />
          {!hasAdv && <div style={{ marginTop: 8 }}><Pending>Tiros, córneres, posesión, faltas, tarjetas y xG por partido requieren una fuente de estadísticas avanzadas (p. ej. plan con <i>fixtures/statistics</i> de API-Football, o FBref/Understat, que no ofrecen API oficial).</Pending></div>}
        </Card>
        <div className="stack">
          <Card title={rh.usesXg ? 'Tendencia de xG (últimos 10)' : 'Tendencia de goles (últimos 10)'}>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={xgTrend}><CartesianGrid stroke="#233140" /><XAxis dataKey="p" stroke="#8b9bab" fontSize={11} /><YAxis stroke="#8b9bab" fontSize={11} width={30} /><Tooltip /><Legend />
                  <Line type="monotone" dataKey={ht.short} stroke="#2ee59d" strokeWidth={2} dot={{ r: 3 }} /><Line type="monotone" dataKey={at.short} stroke="#3fa7ff" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card title="Perfil comparado">
            <div style={{ height: 240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radar}><PolarGrid stroke="#233140" /><PolarAngleAxis dataKey="k" stroke="#8b9bab" fontSize={11} />
                  <Radar dataKey={ht.short} stroke="#2ee59d" fill="#2ee59d" fillOpacity={0.25} /><Radar dataKey={at.short} stroke="#3fa7ff" fill="#3fa7ff" fillOpacity={0.25} /><Legend />
                </RadarChart>
              </ResponsiveContainer>
            </div>
            <div className="tiny muted">Escalas normalizadas 0-100. Ejes sin dato aparecen a 0.</div>
          </Card>
        </div>
      </div>

      <Card title="Contexto competitivo">
        <div className="grid g2">{ctxRow(ht, fx.restDaysHome, fx.matchesLast21Home)}{ctxRow(at, fx.restDaysAway, fx.matchesLast21Away)}</div>
        <div className="small muted" style={{ marginTop: 10 }}>
          Motivación: {[ht, at].map((t) => `${t.short}: ${t.objective ?? 'sin dato'}`).join(' · ')}.
          {fx.competition === 'CL' || fx.competition === 'EL' ? ' Partido europeo: rotaciones posibles en la liga siguiente.' : [ht, at].some((t) => t.competitions.length > 1) ? ' Algún equipo compite en Europa: riesgo de rotaciones.' : ''}
        </div>
      </Card>
    </div>
  );
}

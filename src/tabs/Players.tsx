import { useMemo, useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AvailBadge, Card, ConfBadge, Pending, Seg, SortTable, SourceLine, fmtDateTime, type Col } from '../components/ui';
import { READ_ONLY } from '../env';
import { PLAY_BOOK, type EvaluatedSelection } from '../lib/evaluate';
import { expectedMinutes, isSamePlayer, minutesIfPlays } from '../lib/model';
import { matchesPlayer } from '../lib/names';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import { useApp } from '../state/store';
import type { Player, Position } from '../types';

const p90 = (x: number | undefined, min: number) => (x === undefined || min <= 0 ? undefined : (x / min) * 90);
const n2 = (x?: number) => (x === undefined ? '—' : x.toFixed(2));
const POS_L: Record<Position, string> = { FW: 'Delantero', MF: 'Centrocampista', DF: 'Defensa', GK: 'Portero' };

function colsFor(pos: Position | 'ALL', teamShort: (id: string) => string): Col<Player>[] {
  const base: Col<Player>[] = [
    { key: 'name', label: 'Jugador', value: (p) => p.name, render: (p) => <span><b>{p.name}</b><div className="tiny muted">{teamShort(p.teamId)} · {p.role ?? POS_L[p.position]}</div></span> },
    { key: 'min', label: 'Min', num: true, value: (p) => p.minutes },
    { key: 'st', label: 'Tit.', num: true, value: (p) => p.starts, title: 'Titularidades' },
    { key: 'sp', label: 'P(titular)', num: true, value: (p) => p.startProb, render: (p) => (p.startProb === undefined ? <span className="muted">?</span> : fmtPct(p.startProb, 0)) },
  ];
  const fw: Col<Player>[] = [
    { key: 'g', label: 'Goles', num: true, value: (p) => p.goals },
    { key: 'xg', label: 'xG', num: true, value: (p) => p.xg, render: (p) => n2(p.xg) },
    { key: 'xg90', label: 'xG/90', num: true, value: (p) => p90(p.xg, p.minutes), render: (p) => n2(p90(p.xg, p.minutes)) },
    { key: 'sh90', label: 'Tiros/90', num: true, value: (p) => p90(p.shots, p.minutes), render: (p) => n2(p90(p.shots, p.minutes)) },
    { key: 'sot90', label: 'A puerta/90', num: true, value: (p) => p90(p.sot, p.minutes), render: (p) => n2(p90(p.sot, p.minutes)) },
    { key: 'gi', label: 'G+A', num: true, value: (p) => p.goals + p.assists },
    { key: 'bc', label: 'Ocas. claras', num: true, value: (p) => p.bigChances },
  ];
  const mf: Col<Player>[] = [
    { key: 'a', label: 'Asist.', num: true, value: (p) => p.assists },
    { key: 'xa', label: 'xA', num: true, value: (p) => p.xa, render: (p) => n2(p.xa) },
    { key: 'kp90', label: 'Pases clave/90', num: true, value: (p) => p90(p.keyPasses, p.minutes), render: (p) => n2(p90(p.keyPasses, p.minutes)) },
    { key: 'cc', label: 'Ocas. creadas', num: true, value: (p) => p.chancesCreated },
    { key: 'sh', label: 'Tiros', num: true, value: (p) => p.shots },
    { key: 'xgxa90', label: 'xG+xA/90', num: true, value: (p) => p90((p.xg ?? 0) + (p.xa ?? 0), p.minutes), render: (p) => n2(p90((p.xg ?? 0) + (p.xa ?? 0), p.minutes)) },
  ];
  const df: Col<Player>[] = [
    { key: 'tk', label: 'Entradas', num: true, value: (p) => p.tackles },
    { key: 'int', label: 'Intercep.', num: true, value: (p) => p.interceptions },
    { key: 'clr', label: 'Despejes', num: true, value: (p) => p.clearances },
    { key: 'duel', label: 'Duelos %', num: true, value: (p) => p.duelsWonPct },
    { key: 'f', label: 'Faltas', num: true, value: (p) => p.fouls },
    { key: 'err', label: 'Errores', num: true, value: (p) => p.errors },
    { key: 'y', label: 'Amarillas', num: true, value: (p) => p.yellow },
  ];
  const gk: Col<Player>[] = [
    { key: 'sv', label: 'Paradas', num: true, value: (p) => p.saves },
    { key: 'svp', label: '% paradas', num: true, value: (p) => p.savePct, render: (p) => fmtPct(p.savePct, 0) },
    { key: 'gp', label: 'Goles evitados', num: true, value: (p) => p.goalsPrevented, render: (p) => n2(p.goalsPrevented) },
    { key: 'cs', label: 'Port. a cero', num: true, value: (p) => p.cleanSheets },
    { key: 'l5', label: 'Min. últimos 5', render: (p) => <span className="mono tiny">{p.last5Minutes?.join(' · ') ?? '—'}</span> },
  ];
  if (pos === 'FW') return [...base, ...fw];
  if (pos === 'MF') return [...base, ...mf];
  if (pos === 'DF') return [...base, ...df];
  if (pos === 'GK') return [...base, ...gk];
  return [...base, { key: 'pos', label: 'Pos.', value: (p) => p.position }, ...fw.slice(0, 3), { key: 'a', label: 'Asist.', num: true, value: (p) => p.assists }, { key: 'y', label: 'Amarillas', num: true, value: (p) => p.yellow }];
}

export function Players() {
  const { ds, analysis, route, nav, fixtures, openSelection } = useApp();
  const [pos, setPos] = useState<Position | 'ALL'>('FW');
  const [team, setTeam] = useState('');
  const [q, setQ] = useState('');
  const [onlyUpcoming, setOnlyUpcoming] = useState(true);
  const sel = route.query.get('p');
  const upcomingTeams = useMemo(() => new Set(fixtures.filter((f) => f.status !== 'finalizado').flatMap((f) => [f.homeId, f.awayId])), [fixtures]);
  const rows = useMemo(() => (ds ? ds.players.filter((p) => (pos === 'ALL' || p.position === pos) && (!team || p.teamId === team) && (!onlyUpcoming || upcomingTeams.has(p.teamId)) && p.name.toLowerCase().includes(q.toLowerCase())) : []), [ds, pos, team, q, onlyUpcoming, upcomingTeams]);
  if (!ds || !analysis) return null;
  const player = sel ? ds.players.find((p) => p.id === sel) : undefined;
  const teams = [...new Set(ds.players.map((p) => p.teamId))].map((id) => ds.teams[id]).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="stack">
      <div><h1>Análisis individual de jugadores</h1><div className="muted small">Estadísticas por posición y probabilidades para el próximo partido. Ningún mercado individual se recomienda sin titularidad y minutos esperados.</div></div>
      {!ds.coverage.playerStats && <Pending>No hay fuente de estadísticas de jugadores conectada.</Pending>}
      {ds.mode === 'live' && ds.coverage.playerStats && <div className="banner info small">Estadísticas de jugadores de las webs oficiales: Premier League (Fantasy Premier League y premierleague.com, con xG y registro partido a partido), LaLiga (laliga.com) y Serie A (legaseriea.it, con xG). En LaLiga y Serie A el registro partido a partido se construye desde la puesta en marcha, comparando los totales tras cada jornada. Bundesliga, Ligue 1 y competiciones europeas: sin fuente oficial completa, así que no se calculan sus mercados de jugador.</div>}
      {player && <PlayerDetail p={player} onClose={() => nav('jugadores')} />}
      {(ds.propsMeta?.competitions.length ?? 0) > 0 && <PropsCard />}
      <Card title={`Jugadores (${rows.length})`} right={
        <div className="row">
          <Seg value={pos} onChange={setPos} options={[{ v: 'FW', l: 'Delanteros' }, { v: 'MF', l: 'Centrocampistas' }, { v: 'DF', l: 'Defensas' }, { v: 'GK', l: 'Porteros' }, { v: 'ALL', l: 'Todos' }]} />
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Equipo"><option value="">Todos los equipos</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <input placeholder="Filtrar por nombre" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 160 }} />
          <label className="small row gap-s"><input type="checkbox" checked={onlyUpcoming} onChange={(e) => setOnlyUpcoming(e.target.checked)} /> Solo con partido próximo</label>
        </div>
      }>
        <SortTable rows={rows} cols={colsFor(pos, (id) => ds.teams[id]?.short ?? id)} initialSort={pos === 'GK' ? 'sv' : pos === 'DF' ? 'tk' : pos === 'MF' ? 'xgxa90' : 'xg90'} rowKey={(p) => p.id} onRow={(p) => nav(`jugadores?p=${p.id}`)} max={40} />
      </Card>
      <div className="tiny muted">Las columnas por 90 minutos de jugadores con pocos minutos son ruidosas; el modelo las contrae hacia una media por posición (450 minutos virtuales).</div>
      {void openSelection}
    </div>
  );
}

function PlayerDetail({ p, onClose }: { p: Player; onClose: () => void }) {
  const { ds, analysis, openSelection } = useApp();
  if (!ds || !analysis) return null;
  const team = ds.teams[p.teamId];
  const next = ds.fixtures.filter((f) => f.status !== 'finalizado' && (f.homeId === p.teamId || f.awayId === p.teamId)).sort((a, b) => a.kickoff.localeCompare(b.kickoff))[0];
  const sels = next ? (analysis.byFixture[next.id] ?? []).filter((s) => s.playerId === p.id) : [];
  const avail = ds.availability.filter((a) => isSamePlayer(a, p));
  const em = expectedMinutes(p);
  const opp = next ? ds.teams[next.homeId === p.teamId ? next.awayId : next.homeId] : undefined;
  return (
    <Card title={<span>{p.name} <span className="muted small">· {team?.name} · {p.role ?? POS_L[p.position]}</span></span>} right={<button className="btn sm" onClick={onClose}>Cerrar</button>}>
      <div className="grid g3">
        <div className="stack" style={{ gap: 6 }}>
          <div className="small">Partidos {p.apps} · Titular {p.starts ?? '—'} · {p.minutes} min</div>
          <div className="small">Goles {p.goals}{p.xg !== undefined && ` (xG ${p.xg.toFixed(1)})`} · Asist. {p.assists}{p.xa !== undefined && ` (xA ${p.xa.toFixed(1)})`}</div>
          <div className="small">Tiros {p.shots ?? '—'} · A puerta {p.sot ?? '—'} · Amarillas {p.yellow}{p.penaltyTaker && ' · Lanzador de penaltis'}</div>
          <div className="small">Titularidad prevista: <b>{p.startProb !== undefined ? fmtPct(p.startProb, 0) : 'desconocida'}</b> · Minutos esperados: <b>{Math.round(em.minutes)}'</b>{!em.known && <span className="muted"> (estimados por historial)</span>}</div>
          {avail.map((a) => <div key={a.id} className="small"><AvailBadge s={a.status} /> {a.detail}</div>)}
          <SourceLine s={p.source} />
        </div>
        <div style={{ height: 150 }}>
          <h4>Minutos en los últimos 5 partidos</h4>
          {p.last5Minutes ? (
            <ResponsiveContainer width="100%" height="85%">
              <BarChart data={p.last5Minutes.map((m, i) => ({ i: `-${5 - i}`, m }))}><XAxis dataKey="i" stroke="#8b9bab" fontSize={11} /><YAxis domain={[0, 90]} stroke="#8b9bab" fontSize={11} width={28} /><Tooltip /><Bar dataKey="m" fill="#2ee59d" radius={[3, 3, 0, 0]} /></BarChart>
            </ResponsiveContainer>
          ) : <Pending>Minutos por partido no disponibles.</Pending>}
        </div>
        <div>
          <h4>Próximo partido</h4>
          {next ? <div className="small">{ds.teams[next.homeId]?.name} vs {ds.teams[next.awayId]?.name} · {fmtDateTime(next.kickoff)}<br />Rival: {opp?.name}{opp?.tactics && ` (bloque ${opp.tactics.blockHeight})`}</div> : <div className="small muted">Sin partido próximo cargado.</div>}
        </div>
      </div>
      {sels.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4>Probabilidades estimadas para el próximo partido</h4>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Mercado</th><th className="num">P. modelo</th><th className="num">Cuota</th><th className="num">P. estimada</th><th className="num">VE</th><th>Confianza</th><th>Avisos</th></tr></thead>
              <tbody>
                {sels.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => openSelection(s)}>
                    <td>{s.market}</td><td className="num mono">{fmtPct(s.prob)}</td><td className="num mono">{fmtOdds(s.odds)}</td><td className="num mono">{fmtPct(s.estimated)}</td>
                    <td className={`num mono ${(s.ev ?? 0) > 0 ? 'pos' : 'neg'}`}>{fmtSignedPct(s.ev)}</td><td><ConfBadge c={s.confidence} /></td>
                    <td className="small">{s.dataGaps.length ? <span style={{ color: 'var(--warn)' }}>{s.dataGaps.join(' · ')}</span> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tiny muted" style={{ marginTop: 4 }}>Probabilidad = 1 − e<sup>−λ</sup> (Poisson), con λ = tasa por 90' contraída × minutos esperados/90 × factor del partido (goles esperados del equipo frente a este rival).</div>
        </div>
      )}
    </Card>
  );
}

// ---------- Mercados de jugador por partido, con cuotas bajo demanda ----------
type PropGroup = 'ataque' | 'disciplina';
const PROP_COLS: Record<PropGroup, { k: string; l: string; t: string }[]> = {
  ataque: [
    { k: 'PG', l: 'Marca', t: 'Goleador en cualquier momento' },
    { k: 'PSOT', l: '1+ a puerta', t: 'Al menos 1 tiro a puerta' },
    { k: 'PSOT2', l: '2+ a puerta', t: 'Al menos 2 tiros a puerta' },
    { k: 'PSH1', l: '1+ tiro', t: 'Al menos 1 tiro (bloqueados incluidos)' },
    { k: 'PSH2', l: '2+ tiros', t: 'Al menos 2 tiros' },
    { k: 'PSH3', l: '3+ tiros', t: 'Al menos 3 tiros' },
    { k: 'PA', l: 'Asiste', t: 'Da al menos una asistencia' },
  ],
  disciplina: [
    { k: 'PC', l: 'Tarjeta', t: 'Ve al menos una tarjeta (amarillas/90 del jugador × factor del árbitro)' },
    { k: 'PF1', l: '1+ falta', t: 'Comete al menos 1 falta' },
    { k: 'PF2', l: '2+ faltas', t: 'Comete al menos 2 faltas' },
  ],
};
/** Mercados que se destacan cuando el XI está confirmado (los 2 titulares más probables de cada uno). */
const HIGHLIGHT: { k: string; l: string }[] = [
  { k: 'PSH2', l: '2+ tiros' }, { k: 'PSOT', l: '1+ a puerta' }, { k: 'PG', l: 'Marca' }, { k: 'PC', l: 'Tarjeta' }, { k: 'PF2', l: '2+ faltas' },
];

function PropsCard() {
  const { ds, analysis, openSelection, loadProps, bookmaker } = useApp();
  const meta = ds?.propsMeta;
  // Winamax no publica cuotas de jugadores en The Odds API: no se gastan créditos en descargar las de otras casas
  const wmx = bookmaker === PLAY_BOOK;
  const upcoming = useMemo(() => {
    if (!ds || !meta) return [];
    // Solo partidos con estadísticas de jugadores de los dos equipos
    const withPlayers = new Set(ds.players.filter((p) => p.minutes > 0).map((p) => p.teamId));
    return ds.fixtures.filter((f) => f.status === 'programado' && meta.competitions.includes(f.competition) && withPlayers.has(f.homeId) && withPlayers.has(f.awayId)).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  }, [ds, meta]);
  const [fid, setFid] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string[]>([]);
  const [grp, setGrp] = useState<PropGroup>('ataque');
  if (!ds || !analysis || !meta || !upcoming.length) return null;
  const confirmed = (f: (typeof upcoming)[number]) => f.lineups?.home.status === 'confirmada' && f.lineups.away.status === 'confirmada';
  // Por defecto, el primer partido con los dos XI confirmados (es cuando estos mercados tienen sentido)
  const fx = upcoming.find((f) => f.id === fid) ?? upcoming.find(confirmed) ?? upcoming[0];
  const xi = confirmed(fx);
  const starter = (p: Player) => { const lu = p.teamId === fx.homeId ? fx.lineups?.home : fx.lineups?.away; return !!lu?.starters.some((n) => n === p.id || matchesPlayer(n, p)); };
  const loaded = meta.loaded[fx.id];
  const sels = analysis.byFixture[fx.id] ?? [];
  const bySel = new Map(sels.filter((s) => s.group === 'jugadores').map((s) => [s.id, s]));
  const cols = PROP_COLS[grp];
  const sortKey = grp === 'ataque' ? 'PSOT' : 'PC';
  const rows = ds.players
    .filter((p) => (p.teamId === fx.homeId || p.teamId === fx.awayId) && p.position !== 'GK' && bySel.has(`PSOT:${p.id}`))
    // Con XI confirmado: solo titulares. Sin él: titulares probables (≥ 30 %) o con cuota
    .filter((p) => (xi ? starter(p) : (p.startProb ?? 0) >= 0.3 || cols.some((c) => bySel.get(`${c.k}:${p.id}`)?.odds)))
    .sort((a, b) => (bySel.get(`${sortKey}:${b.id}`)?.prob ?? 0) - (bySel.get(`${sortKey}:${a.id}`)?.prob ?? 0));
  const highlights = xi ? HIGHLIGHT.map((h) => ({ ...h, top: rows.map((p) => bySel.get(`${h.k}:${p.id}`)).filter((x): x is EvaluatedSelection => !!x).sort((a, b) => b.estimated - a.estimated).slice(0, 2) })).filter((h) => h.top.length) : [];
  const day = fx.kickoff.slice(0, 10);
  const sameDay = upcoming.filter((f) => f.kickoff.slice(0, 10) === day && !meta.loaded[f.id]);
  const label = (f: typeof fx) => `${ds.teams[f.homeId]?.short ?? f.homeId} vs ${ds.teams[f.awayId]?.short ?? f.awayId} · ${fmtDateTime(f.kickoff)}`;
  const run = async (ids: string[]) => {
    setBusy(true); setMsg([]);
    try {
      const r = await loadProps(ids);
      setMsg([`${r.loaded} partido(s) con cuotas de jugadores cargadas.`, ...r.skipped]);
    } catch (e) { setMsg([(e as Error).message]); } finally { setBusy(false); }
  };
  const cell = (s?: EvaluatedSelection) => {
    if (!s) return <span className="muted">—</span>;
    const tip = `${s.label}
Modelo ${(s.prob * 100).toFixed(0)} %${s.rawProb !== undefined ? ` (sin calibrar ${(s.rawProb * 100).toFixed(0)} %)` : ''}${s.odds ? `
Cuota ${s.odds.toFixed(2)} (${s.bookmaker}) · implícita ${((s.implied ?? 0) * 100).toFixed(0)} %
Estimada ${(s.estimated * 100).toFixed(0)} % · VE ${((s.ev ?? 0) * 100).toFixed(1)} %` : ''}`;
    return (
      <span title={tip} className="clickable" onClick={() => openSelection(s)}>
        <span className="mono">{fmtPct(s.prob, 0)}</span>
        {s.odds
          ? <span className={`mono tiny ${s.isValue ? 'pos' : 'muted'}`}> @{fmtOdds(s.odds)}{s.isValue ? ' ★' : ''}</span>
          : s.estimated > 0.02 && <div className="mono tiny muted" title="Cuota mínima para que tenga valor según la probabilidad estimada (+3 % de margen)">≥{(1.03 / s.estimated).toFixed(2)}</div>}
      </span>
    );
  };
  return (
    <Card title="Mercados de jugador por partido (Premier, LaLiga y Serie A)" right={
      <div className="row">
        <Seg value={grp} onChange={setGrp} options={[{ v: 'ataque', l: 'Tiros y goles' }, { v: 'disciplina', l: 'Tarjetas y faltas' }]} />
        <select value={fx.id} onChange={(e) => setFid(e.target.value)} aria-label="Partido">
          {upcoming.map((f) => <option key={f.id} value={f.id}>{confirmed(f) ? '● XI · ' : ''}{meta.loaded[f.id] ? '✓ ' : ''}{label(f)}</option>)}
        </select>
        {!READ_ONLY && !wmx && <button className="btn sm" disabled={busy} onClick={() => run([fx.id])}>{busy ? <><span className="spin-s" /> Cargando…</> : `${loaded ? 'Recargar' : 'Cargar'} cuotas (${meta.costPerFixture} créditos)`}</button>}
        {!READ_ONLY && !wmx && sameDay.length > 1 && <button className="btn sm" disabled={busy} onClick={() => run(sameDay.map((f) => f.id))}>Todos los del día ({sameDay.length * meta.costPerFixture} créditos)</button>}
      </div>
    }>
      <div className="tiny muted" style={{ marginBottom: 6 }}>
        {wmx
          ? 'Winamax no publica cuotas de jugadores en The Odds API: aquí solo hay probabilidades del modelo. Pulsa una celda y escribe la cuota que veas en Winamax para saber si tiene valor.'
          : <>{loaded ? `Cuotas cargadas: ${fmtDateTime(loaded)}.` : 'Sin cuotas de jugadores para este partido: solo probabilidades del modelo.'}
            {meta.remaining !== undefined && ` Créditos de The Odds API: ${meta.remaining}.`} Las cuotas no se descargan solas: cada partido gasta {meta.costPerFixture} créditos.</>}
      </div>
      {msg.length > 0 && <div className="banner info small">{msg.map((m, i) => <div key={i}>{m}</div>)}</div>}
      {xi
        ? <div className="banner info small">Alineaciones confirmadas ({fx.lineups!.home.source?.name ?? 'fuente'}{fx.lineups!.home.source?.fetchedAt ? `, ${fmtDateTime(fx.lineups!.home.source.fetchedAt)}` : ''}): solo se muestran los titulares, con titularidad 100 %. Debajo de cada probabilidad, la cuota mínima de Winamax a partir de la cual tendría valor.</div>
        : <div className="banner demo small">XI aún sin confirmar (salen ~1 h antes; la app los consulta sola desde 75 min antes): titularidad estimada por los últimos partidos. Los mercados de jugador se afinan mucho con el XI confirmado.</div>}
      {highlights.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
          {highlights.map((h) => (
            <div key={h.k} className="card" style={{ padding: '6px 10px', minWidth: 170 }}>
              <div className="tiny muted">{h.l}</div>
              {h.top.map((s) => <div key={s.id} className="small clickable" onClick={() => openSelection(s)}>{s.label.replace(/ (marca|1\+.*|2\+.*|ve tarjeta)$/, '')} <b className="mono">{fmtPct(s.estimated, 0)}</b> <span className="mono tiny muted">≥{(1.03 / s.estimated).toFixed(2)}</span></div>)}
            </div>
          ))}
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Jugador</th><th className="num" title="Probabilidad de ser titular (estimada por los últimos partidos)">Titular</th><th className="num" title="Minutos esperados si juega">Min</th>{cols.map((c) => <th key={c.k} className="num" title={c.t}>{c.l}</th>)}</tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td><b>{p.name}</b> <span className="tiny muted">{ds.teams[p.teamId]?.short} · {POS_L[p.position]}</span>{p.last5Minutes && <div className="tiny muted mono" title="Minutos en los últimos 5 partidos del equipo">{p.last5Minutes.join(' · ')}</div>}</td>
                <td className="num mono">{p.startProb !== undefined ? fmtPct(p.startProb, 0) : '?'}</td>
                <td className="num mono">{Math.round(minutesIfPlays(p).minutes)}'</td>
                {cols.map((c) => <td key={c.k} className="num">{cell(bySel.get(`${c.k}:${p.id}`))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        Probabilidades condicionadas a que el jugador juegue (estas apuestas se suelen anular si no participa; compruébalo en tu casa).
        Tasas por 90' de la temporada (tiros con bloqueados, tiros a puerta y faltas de las webs oficiales; xG de FPL o de la Serie A, en LaLiga goles reales) × minutos esperados × fuerza del partido. Tarjetas: amarillas/90 del jugador × factor del árbitro (si hay historial). Faltas: tasa propia del jugador, sin ajuste por rival.
        Con cuotas cargadas, el nivel del modelo se calibra con la media del mercado en titulares probables: solo cuenta como valor lo que se aparta de ese patrón (★).
        Los suplentes probables nunca se recomiendan.
      </div>
    </Card>
  );
}

// Sección NBA: partidos con previsión del modelo, jugadores (props), clasificación, value bets y combinadas del día.
import { useEffect, useMemo, useState } from 'react';
import { getNbaData, postNbaProps, postNbaRefresh } from '../api/client';
import { Ago } from '../components/refresh';
import { BasketballIcon } from '../components/SportIcons';
import { Card, Kpi, Pending, Seg, SortTable, fmtDay, fmtTime, type Col } from '../components/ui';
import { READ_ONLY } from '../env';
import { COMBO_DEFS } from '../lib/combos';
import { buildNbaCombo, evaluateNba, fitNba, nbaStandings, type NbaPrediction, type NbaSelection } from '../lib/nba';
import { evaluateNbaProps, fitProps, PROP_KEYS, PROP_STATS, projectGame, type PropsFit } from '../lib/nbaProps';
import { fmtOdds, fmtPct, fmtSignedPct } from '../lib/odds';
import type { NbaDataset } from '../types';

type View = 'partidos' | 'jugadores' | 'clasificacion' | 'value' | 'combinadas';
const localDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

export function NbaHome() {
  const [ds, setDs] = useState<NbaDataset | null>(null);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>('partidos');
  useEffect(() => { getNbaData().then(setDs).catch((e: Error) => setErr(e.message)); }, []);
  const model = useMemo(() => (ds ? fitNba(ds) : null), [ds]);
  const ev = useMemo(() => (ds && model ? evaluateNba(ds, model) : null), [ds, model]);
  const pfit = useMemo(() => (ds ? fitProps(ds) : null), [ds]);
  const propSels = useMemo(() => (ds && pfit ? evaluateNbaProps(ds, pfit) : []), [ds, pfit]);
  const allSels = useMemo(() => [...(ev?.selections ?? []), ...propSels], [ev, propSels]);
  const refresh = async () => {
    setBusy(true);
    try { setDs(await postNbaRefresh()); setErr(undefined); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <div className="row spread">
        <div className="row" style={{ gap: 12 }}>
          <BasketballIcon size={34} />
          <div><h1>NBA</h1><div className="muted small">Previsión de cada partido y de cada jugador, comparada con el mercado sin margen.</div></div>
        </div>
        <div className="row">
          <Seg value={view} onChange={setView} options={[{ v: 'partidos', l: 'Partidos' }, { v: 'jugadores', l: 'Jugadores' }, { v: 'clasificacion', l: 'Clasificación' }, { v: 'value', l: 'Value bets' }, { v: 'combinadas', l: 'Combinadas' }]} />
          {!READ_ONLY && <button className="btn" disabled={busy} onClick={refresh}>{busy ? <><span className="spin-s" /> Actualizando…</> : '⟳ Actualizar'}</button>}
          {ds && <span className="tiny muted">Datos: <Ago iso={ds.generatedAt} /></span>}
        </div>
      </div>
      {err && <Pending>{err}</Pending>}
      {!ds && !err && <div className="card row" style={{ gap: 12 }}><div className="spinner" /><div>Cargando la NBA… (la primera vez descarga la temporada: ~1 min por el límite de 5 peticiones/minuto)</div></div>}
      {ds && model && ev && (
        <>
          <div className="grid g4">
            <Kpi label="Partidos jugados" value={model.fitGames} sub={`Temporada ${ds.season}/${String(ds.season + 1).slice(2)}`} />
            <Kpi label="Ventaja de campo (estimada)" value={`${model.hca.toFixed(1)} pts`} sub={`Media por equipo ${model.mu.toFixed(1)} pts`} />
            <Kpi label="Value bets recomendadas" value={allSels.filter((s) => s.recommended).length} sub={`${allSels.filter((s) => s.isValue).length} con valor · ${propSels.filter((s) => s.recommended).length} de jugadores`} />
            <Kpi label="Partidos con cuotas" value={new Set(ds.odds.map((o) => o.fixtureId)).size} sub={`${ev.predictions.length} con previsión · ${Object.keys(ds.propsMeta?.loaded ?? {}).length} con cuotas de jugadores`} />
          </div>
          {view === 'partidos' && <Games ds={ds} preds={ev.predictions} sels={ev.selections} />}
          {view === 'clasificacion' && <Standings ds={ds} model={model} />}
          {view === 'jugadores' && <Players ds={ds} pfit={pfit} preds={ev.predictions} propSels={propSels} onDs={setDs} />}
          {view === 'value' && <Values sels={allSels} />}
          {view === 'combinadas' && <Combos sels={allSels} />}
          <details className="small muted">
            <summary>Fuentes, modelo y limitaciones</summary>
            <ul className="clean" style={{ marginTop: 6 }}>
              {ds.sources.map((s, i) => <li key={i}>{s.name}</li>)}
              {ds.warnings.map((w, i) => <li key={`w${i}`}>{w.message}</li>)}
              <li>Modelo: ataque y defensa por equipo con los resultados (más peso a lo reciente), ventaja de campo estimada ({model.hca.toFixed(1)} pts), −1,5 pts por jugar en noches seguidas. Margen ~ Normal(σ {model.sdMargin.toFixed(1)}), total ~ Normal(σ {model.sdTotal.toFixed(1)}), medidos en los residuos.</li>
              <li>La probabilidad estimada mezcla el modelo (30 %) con el mercado sin margen (70 %), tras corregir el sesgo medio del modelo en cada tipo de mercado. El ganador incluye la prórroga.</li>
              {pfit && <li>Jugadores (nba.com, {pfit.players} jugadores): minutos esperados (últimos 20 partidos, más peso a lo reciente) × producción por minuto de la temporada × ajuste por rival (puntos, rebotes y asistencias). Distribución binomial negativa con dispersión medida fuera de muestra. Validación hacia delante (cada partido predicho solo con los anteriores): {PROP_KEYS.map((k) => `${PROP_STATS[k].label.toLowerCase()} error medio ${pfit.stats[k].mae.toFixed(2)} (media simple ${pfit.stats[k].maeNaive.toFixed(2)}), P(más) prevista ${fmtPct(pfit.stats[k].pOverPred, 0)} vs real ${fmtPct(pfit.stats[k].pOverReal, 0)}`).join(' · ')}. En las cuotas de jugadores el modelo pesa un 35 % y el mercado sin margen un 65 %.</li>}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}

function Games({ ds, preds, sels }: { ds: NbaDataset; preds: NbaPrediction[]; sels: NbaSelection[] }) {
  const recent = ds.games.filter((g) => g.status !== 'programado' && Date.now() - new Date(g.datetime).getTime() < 36 * 3600e3);
  const byDay = new Map<string, NbaPrediction[]>();
  for (const p of preds) byDay.set(localDay(p.game.datetime), [...(byDay.get(localDay(p.game.datetime)) ?? []), p]);
  const line = (gid: string, k: 'SPR' | 'TOT') => ds.odds.find((o) => o.fixtureId === gid && o.selectionId.startsWith(k) && o.selectionId.endsWith(k === 'SPR' ? ':H' : ':O'));
  return (
    <div className="stack">
      {[...byDay.entries()].slice(0, 4).map(([day, ps]) => (
        <div key={day}>
          <h4 style={{ margin: '4px 0 10px', textTransform: 'capitalize' }}>{fmtDay(ps[0].game.datetime)} · {ps.length} partido{ps.length > 1 ? 's' : ''}</h4>
          <div className="grid gauto">
            {ps.map((p) => {
              const H = ds.teams[p.game.homeId], A = ds.teams[p.game.awayId];
              const spr = line(p.game.id, 'SPR'), tot = line(p.game.id, 'TOT');
              const best = sels.filter((s) => s.gameId === p.game.id && s.recommended).sort((a, b) => (b.ev ?? 0) - (a.ev ?? 0))[0];
              return (
                <div key={p.game.id} className="match-card" style={{ cursor: 'default' }}>
                  <div className="row spread small muted"><span>{fmtTime(p.game.datetime)}</span>{(p.restHome === 1 || p.restAway === 1) && <span className="badge b-baja">Noches seguidas</span>}</div>
                  <div className="teams">
                    <span className="t">{A?.name}<div className="mono muted small">{p.awayPts.toFixed(1)} pts</div></span>
                    <span className="muted mono small">@</span>
                    <span className="t r">{H?.name}<div className="mono muted small">{p.homePts.toFixed(1)} pts</div></span>
                  </div>
                  <div>
                    <div className="probbar"><div style={{ width: `${(1 - p.pHome) * 100}%`, background: 'var(--accent2)' }} /><div style={{ width: `${p.pHome * 100}%`, background: 'var(--accent)' }} /></div>
                    <div className="row spread tiny muted mono" style={{ marginTop: 3 }}><span>{A?.abbr} {fmtPct(1 - p.pHome, 0)}</span><span>{H?.abbr} {fmtPct(p.pHome, 0)}</span></div>
                  </div>
                  <div className="row spread small">
                    <span className="muted">Modelo: {H?.abbr} {p.margin >= 0 ? '−' : '+'}{Math.abs(p.margin).toFixed(1)} · total {p.total.toFixed(1)}</span>
                    <span className="muted">Mercado: {spr ? `${H?.abbr} ${spr.selectionId.split(':')[1]}` : '—'} · {tot ? `total ${tot.selectionId.split(':')[1]}` : '—'}</span>
                  </div>
                  {best && <span className="badge b-blue">Valor: {best.label} @{fmtOdds(best.odds)} (VE {fmtSignedPct(best.ev, 0)})</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {!preds.length && <Card><div className="muted">No hay partidos próximos con previsión (cada equipo necesita al menos 5 partidos jugados).</div></Card>}
      {recent.length > 0 && (
        <Card title="Resultados recientes">
          <div className="grid gauto" style={{ gap: 6 }}>
            {recent.map((g) => <div key={g.id} className="small mono">{ds.teams[g.awayId]?.abbr} {g.awayScore} @ {ds.teams[g.homeId]?.abbr} {g.homeScore}{g.status === 'en_juego' ? ' (en juego)' : ''}</div>)}
          </div>
        </Card>
      )}
    </div>
  );
}

function Players({ ds, pfit, preds, propSels, onDs }: { ds: NbaDataset; pfit: PropsFit | null; preds: NbaPrediction[]; propSels: NbaSelection[]; onDs: (d: NbaDataset) => void }) {
  const games = preds.map((p) => p.game).filter((g) => new Date(g.datetime).getTime() > Date.now() - 3 * 3600e3);
  const [gid, setGid] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const g = games.find((x) => x.id === gid) ?? games[0];
  const proj = useMemo(() => (pfit && g ? projectGame(ds, pfit, g) : []), [ds, pfit, g]);
  if (!pfit) return <Card><div className="muted">No hay estadísticas de jugadores de nba.com (ver «Fuentes, modelo y limitaciones»).</div></Card>;
  if (!g) return <Card><div className="muted">No hay partidos próximos.</div></Card>;
  const meta = ds.propsMeta;
  const cost = meta?.costPerGame ?? 4;
  const loadedAt = meta?.loaded[g.id];
  const dayPending = games.filter((x) => localDay(x.datetime) === localDay(g.datetime) && !meta?.loaded[x.id]);
  const load = async (ids: string[]) => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await postNbaProps(ids);
      onDs(r.ds);
      setMsg(`${r.loaded} partido(s) con cuotas de jugadores cargadas.${r.skipped.length ? ` No cargados: ${r.skipped.join(' · ')}` : ''}`);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const H = ds.teams[g.homeId], A = ds.teams[g.awayId];
  // Líneas de las casas: pareja más/menos por jugador, estadística y línea
  const lines = new Map<string, { o?: NbaSelection; u?: NbaSelection }>();
  for (const s of propSels.filter((x) => x.gameId === g.id)) {
    const [, st, ln, side, pid] = s.id.split(':');
    const k = `${pid}|${st}|${ln}`;
    const x = lines.get(k) ?? {};
    if (side === 'O') x.o = s; else x.u = s;
    lines.set(k, x);
  }
  type LRow = { k: string; name: string; stat: string; line: number; mu: number; o?: NbaSelection; u?: NbaSelection; best?: NbaSelection };
  const lrows: LRow[] = [...lines.entries()].map(([k, x]) => {
    const [pid, st, ln] = k.split('|');
    const pj = proj.find((p) => p.player.id === pid);
    const best = [x.o, x.u].filter(Boolean).sort((a, b) => (b!.ev ?? -1) - (a!.ev ?? -1))[0];
    return { k, name: ds.players?.[pid]?.name ?? pid, stat: st, line: Number(ln), mu: pj?.mu[st as keyof typeof PROP_STATS] ?? NaN, ...x, best };
  });
  const confBadge = (c?: string) => c && <span className={`badge ${c === 'Media' ? 'b-media' : c === 'Baja' ? 'b-baja' : 'b-sin'}`}>{c}</span>;
  const cols: Col<(typeof proj)[number]>[] = [
    { key: 'n', label: 'Jugador', value: (p) => p.player.name, render: (p) => <span><b>{p.player.name}</b>{!p.active && <span className="badge b-sin" style={{ marginLeft: 6 }} title="No jugó el último partido de su equipo">¿baja?</span>}</span> },
    { key: 't', label: 'Equipo', value: (p) => ds.teams[p.teamId]?.abbr },
    { key: 'g', label: 'PJ', num: true, value: (p) => p.games },
    { key: 'm', label: 'Min', num: true, value: (p) => p.min, render: (p) => <span title={`Variación de minutos ${(p.minCv * 100).toFixed(0)} %`}>{p.min.toFixed(1)}</span> },
    ...PROP_KEYS.map((k): Col<(typeof proj)[number]> => ({
      key: k, label: PROP_STATS[k].label, num: true, value: (p) => p.mu[k],
      render: (p) => <span title={`Temporada ${p.season[k].toFixed(1)} · últimos 5 ${p.last5[k].toFixed(1)}`}><b>{p.mu[k].toFixed(1)}</b> <span className="tiny muted">({p.season[k].toFixed(1)})</span></span>,
    })),
  ];
  const lcols: Col<LRow>[] = [
    { key: 'n', label: 'Jugador', value: (r) => r.name, render: (r) => <b>{r.name}</b> },
    { key: 's', label: 'Mercado', value: (r) => `${r.stat}${r.line}`, render: (r) => `${PROP_STATS[r.stat as keyof typeof PROP_STATS]?.label} ${r.line}` },
    { key: 'mu', label: 'Previsión', num: true, value: (r) => r.mu, render: (r) => (isFinite(r.mu) ? r.mu.toFixed(1) : '—') },
    { key: 'o', label: 'Más', num: true, value: (r) => r.o?.odds, render: (r) => fmtOdds(r.o?.odds) },
    { key: 'u', label: 'Menos', num: true, value: (r) => r.u?.odds, render: (r) => fmtOdds(r.u?.odds) },
    { key: 'pm', label: 'P(más) modelo', num: true, value: (r) => r.o?.prob, render: (r) => fmtPct(r.o?.prob, 0) },
    { key: 'pf', label: 'P(más) mercado', num: true, value: (r) => r.o?.fair, render: (r) => fmtPct(r.o?.fair, 0) },
    { key: 'b', label: 'Mejor lado', value: (r) => r.best?.ev, render: (r) => r.best && <span>{r.best.id.split(':')[3] === 'O' ? 'Más' : 'Menos'} <span className={`mono ${(r.best.ev ?? 0) > 0 ? 'pos' : 'neg'}`}>VE {fmtSignedPct(r.best.ev, 0)}</span></span> },
    { key: 'c', label: 'Confianza', value: (r) => r.best?.confidence, render: (r) => confBadge(r.best?.confidence) },
  ];
  return (
    <div className="stack">
      <Card title="Previsión por jugador" right={
        <select value={g.id} onChange={(e) => { setGid(e.target.value); setMsg(undefined); }} aria-label="Partido">
          {games.map((x) => <option key={x.id} value={x.id}>{fmtDay(x.datetime)} {fmtTime(x.datetime)} · {ds.teams[x.awayId]?.abbr} @ {ds.teams[x.homeId]?.abbr}{meta?.loaded[x.id] ? ' ✓' : ''}</option>)}
        </select>
      }>
        <div className="small muted" style={{ marginBottom: 8 }}>{A?.name} @ {H?.name}. Previsión para este partido (entre paréntesis, media de la temporada; pasa el ratón para ver los últimos 5). Solo jugadores con 8+ partidos y 15+ minutos esperados.</div>
        <SortTable rows={proj} cols={cols} initialSort="PTS" rowKey={(p) => p.player.id} max={30} />
      </Card>
      <Card title="Líneas de las casas" right={!READ_ONLY && (
        <div className="row">
          <span className="tiny muted">{meta?.remaining !== undefined ? `${meta.remaining} créditos este mes` : ''}</span>
          <button className="btn sm" disabled={busy} onClick={() => load([g.id])}>{busy ? <><span className="spin-s" /> Cargando…</> : `${loadedAt ? '⟳ Recargar' : 'Cargar'} cuotas de este partido (${cost} créditos)`}</button>
          {dayPending.length > 1 && <button className="btn sm" disabled={busy} onClick={() => load(dayPending.map((x) => x.id))}>Todos los del día ({dayPending.length * cost} créditos)</button>}
        </div>
      )}>
        {msg && <div className="small" style={{ marginBottom: 8 }}>{msg}</div>}
        {loadedAt && <div className="tiny muted" style={{ marginBottom: 6 }}>Cuotas de jugadores de <Ago iso={loadedAt} />. Para cada línea, la casa con menor margen.</div>}
        {lrows.length ? <SortTable rows={lrows} cols={lcols} initialSort="b" rowKey={(r) => r.k} max={60} /> : (
          <div className="muted small">{loadedAt ? 'La casa aún no publica cuotas de jugadores para este partido (suelen salir el mismo día).' : `Las cuotas de jugadores no se descargan solas: cada partido cuesta ${cost} créditos de The Odds API (puntos, rebotes, asistencias y triples). Cárgalas cuando quieras analizar un partido.`}</div>
        )}
      </Card>
    </div>
  );
}

function Standings({ ds, model }: { ds: NbaDataset; model: ReturnType<typeof fitNba> }) {
  const st = nbaStandings(ds, model);
  type Row = (typeof st.East)[number];
  const cols: Col<Row>[] = [
    { key: 't', label: 'Equipo', value: (r) => r.team.name, render: (r) => <span><b>{r.team.abbr}</b> <span className="muted small">{r.team.name}</span></span> },
    { key: 'wl', label: 'V-D', num: true, value: (r) => r.r.w / Math.max(1, r.r.games), render: (r) => `${r.r.w}-${r.r.l}` },
    { key: 'l10', label: 'Últ. 10', value: (r) => r.r.last10 },
    { key: 's', label: 'Racha', value: (r) => r.r.streak },
    { key: 'h', label: 'Casa', value: (r) => r.r.homeRec },
    { key: 'a', label: 'Fuera', value: (r) => r.r.awayRec },
    { key: 'pf', label: 'Pts a favor', num: true, value: (r) => r.r.ppg, render: (r) => r.r.ppg.toFixed(1) },
    { key: 'pa', label: 'Pts en contra', num: true, value: (r) => r.r.oppg, render: (r) => r.r.oppg.toFixed(1) },
    { key: 'net', label: 'Valoración neta', num: true, value: (r) => r.r.net, render: (r) => <span className={r.r.net >= 0 ? 'pos' : 'neg'}>{r.r.net >= 0 ? '+' : ''}{r.r.net.toFixed(1)}</span>, title: 'Puntos por encima de un equipo medio, ajustados por rival y campo' },
  ];
  return (
    <div className="grid g2">
      <Card title="Conferencia Este"><SortTable rows={st.East} cols={cols} rowKey={(r) => r.team.id} /></Card>
      <Card title="Conferencia Oeste"><SortTable rows={st.West} cols={cols} rowKey={(r) => r.team.id} /></Card>
    </div>
  );
}

function Values({ sels }: { sels: NbaSelection[] }) {
  const [only, setOnly] = useState<'rec' | 'all'>('rec');
  const [kind, setKind] = useState<'todo' | 'partido' | 'jugador'>('todo');
  const rows = sels.filter((s) => s.isValue && (only === 'all' || s.recommended) && (kind === 'todo' || (kind === 'jugador') === !!s.playerId));
  const cols: Col<NbaSelection>[] = [
    { key: 'g', label: 'Partido', value: (s) => s.kickoff, render: (s) => <span>{s.gameLabel}<div className="tiny muted">{fmtDay(s.kickoff)} · {fmtTime(s.kickoff)}</div></span> },
    { key: 'm', label: 'Mercado', value: (s) => s.market, render: (s) => <span><b>{s.label}</b><div className="tiny muted">{s.market}</div></span> },
    { key: 'o', label: 'Cuota', num: true, value: (s) => s.odds, render: (s) => fmtOdds(s.odds) },
    { key: 'i', label: 'P. implícita', num: true, value: (s) => s.implied, render: (s) => fmtPct(s.implied) },
    { key: 'f', label: 'P. mercado s/margen', num: true, value: (s) => s.fair, render: (s) => fmtPct(s.fair) },
    { key: 'p', label: 'P. modelo', num: true, value: (s) => s.prob, render: (s) => fmtPct(s.prob) },
    { key: 'e', label: 'P. estimada', num: true, value: (s) => s.estimated, render: (s) => <b>{fmtPct(s.estimated)}</b> },
    { key: 'v', label: 'VE', num: true, value: (s) => s.ev, render: (s) => <b className="pos">{fmtSignedPct(s.ev)}</b> },
    { key: 'c', label: 'Confianza', value: (s) => s.confidence, render: (s) => <span className={`badge ${s.confidence === 'Media' ? 'b-media' : s.confidence === 'Baja' ? 'b-baja' : 'b-sin'}`}>{s.confidence}</span> },
    { key: 'r', label: 'Por qué / riesgos', render: (s) => <span className="small">{s.reasons[0]}{s.risks[1] && <div style={{ color: 'var(--warn)' }}>{s.risks[1]}</div>}</span> },
  ];
  return (
    <Card title={`${rows.length} selecciones`} right={<div className="row"><Seg value={kind} onChange={setKind} options={[{ v: 'todo', l: 'Todo' }, { v: 'partido', l: 'Partido' }, { v: 'jugador', l: 'Jugadores' }]} /><Seg value={only} onChange={setOnly} options={[{ v: 'rec', l: 'Recomendadas' }, { v: 'all', l: 'Todas con valor' }]} /></div>}>
      <SortTable rows={rows} cols={cols} initialSort="v" rowKey={(s) => s.gameId + s.id} max={40} />
      <div className="tiny muted" style={{ marginTop: 6 }}>Sin parte oficial de lesiones: la confianza máxima es «media». Revisa las bajas antes de apostar. Las cuotas de jugadores solo aparecen en los partidos en que las hayas cargado (pestaña Jugadores).</div>
    </Card>
  );
}

function Combos({ sels }: { sels: NbaSelection[] }) {
  const days = [...new Set(sels.filter((s) => s.odds && new Date(s.kickoff).getTime() > Date.now()).map((s) => localDay(s.kickoff)))].sort();
  const [dayPick, setDay] = useState<string>();
  const day = dayPick && days.includes(dayPick) ? dayPick : days[0];
  const [ti, setTi] = useState(0);
  const [mode, setMode] = useState<'probabilidad' | 'valor'>('probabilidad');
  const [variant, setVariant] = useState(0);
  const def = COMBO_DEFS[ti];
  const c = day ? buildNbaCombo(sels, def.target, def.minLegs, def.maxLegs, mode, day, variant) : null;
  return (
    <Card title="Combinadas NBA" right={
      <div className="row">
        <select value={day} onChange={(e) => { setDay(e.target.value); setVariant(0); }} aria-label="Día">{days.map((d) => <option key={d} value={d}>{new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}</option>)}</select>
        <select value={ti} onChange={(e) => { setTi(Number(e.target.value)); setVariant(0); }} aria-label="Cuota objetivo">{COMBO_DEFS.map((d, i) => <option key={d.key} value={i}>Cuota ≈ {d.target} · {d.label}</option>)}</select>
        <Seg value={mode} onChange={(m) => { setMode(m); setVariant(0); }} options={[{ v: 'probabilidad', l: 'Mayor probabilidad' }, { v: 'valor', l: 'Mayor valor' }]} />
        <button className="btn sm primary" onClick={() => setVariant(variant + 1)}>↻ Otra combinada</button>
      </div>
    }>
      {!c ? <div className="muted">No hay partidos próximos con cuotas.</div> : c.reason ? <div className="muted">{c.reason}</div> : (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="mono">Cuota total <b>{c.odds.toFixed(2)}</b></span>
            <span className="mono">P. conjunta <b>{fmtPct(c.p)}</b></span>
            <span className={`mono ${c.ev > 0 ? 'pos' : 'neg'}`}>VE {fmtSignedPct(c.ev)}</span>
            <span className="tiny muted">Variante {variant % Math.max(1, c.alternatives) + 1} de {c.alternatives}</span>
          </div>
          <div className="tbl-wrap"><table>
            <thead><tr><th>Partido</th><th>Selección</th><th className="num">Cuota</th><th className="num">P. estimada</th><th className="num">VE</th><th>Por qué</th></tr></thead>
            <tbody>{c.legs.map((l) => (
              <tr key={l.gameId + l.id}><td>{l.gameLabel}<div className="tiny muted">{fmtTime(l.kickoff)}</div></td><td><b>{l.label}</b><div className="tiny muted">{l.market}</div></td>
                <td className="num mono">{fmtOdds(l.odds)}</td><td className="num mono">{fmtPct(l.estimated)}</td><td className={`num mono ${(l.ev ?? 0) > 0 ? 'pos' : 'neg'}`}>{fmtSignedPct(l.ev)}</td><td className="small">{l.reasons[0]}</td></tr>
            ))}</tbody>
          </table></div>
          <div className="tiny muted" style={{ marginTop: 6 }}>Todas del mismo día, una selección por partido (también las de jugador: así no se combinan apuestas correlacionadas del mismo partido). La probabilidad conjunta asume independencia entre partidos.</div>
        </>
      )}
    </Card>
  );
}

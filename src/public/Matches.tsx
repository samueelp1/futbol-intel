// Partidos de hoy y mañana (lista por competición) y la ficha de cada partido.
import { useMemo, useState } from 'react';
import type { Outcome, PubMatch, PublicData, PubTeam } from './data';
import { dayTitle, localDay, odds, oneIn, pct, time } from './format';
import { Crest, Empty, FormDots, ProbBar, Section } from './ui';

function statusText(m: PubMatch) {
  if (m.status === 'finalizado' && m.score) return { main: `${m.score.home} - ${m.score.away}`, sub: 'Final' };
  if (m.status === 'en_juego') return { main: m.score ? `${m.score.home} - ${m.score.away}` : 'En juego', sub: 'En directo' };
  return { main: time(m.kickoff), sub: '' };
}
const favOutcome = (m: PubMatch): Outcome | undefined => m.read.favorite;

function MatchRow({ m }: { m: PubMatch }) {
  const st = statusText(m);
  const fav = favOutcome(m);
  return (
    <a className="mrow" href={`#/partido/${encodeURIComponent(m.id)}`}>
      <div className={`mrow-time${m.status === 'en_juego' ? ' live' : ''}`}><b>{st.main}</b>{st.sub && <span>{st.sub}</span>}</div>
      <div className="mrow-teams">
        <div className={fav === 'H' ? 'fav-side' : ''}><Crest team={m.home} size={22} /><span>{m.home.name}</span></div>
        <div className={fav === 'A' ? 'fav-side' : ''}><Crest team={m.away} size={22} /><span>{m.away.name}</span></div>
      </div>
      {m.probs ? (
        <div className="mrow-probs" aria-label="Probabilidades">
          {(['H', 'D', 'A'] as Outcome[]).map((o) => (
            <span key={o} className={fav === o ? 'on' : ''}><small>{o === 'H' ? '1' : o === 'D' ? 'X' : '2'}</small>{pct(m.probs![o])}</span>
          ))}
        </div>
      ) : <div className="mrow-probs muted small">Sin datos</div>}
      {m.value && <span className="chip chip-good mrow-chip" title="Hemos encontrado una apuesta con valor en este partido">Valor</span>}
    </a>
  );
}

export function Matches({ data }: { data: PublicData }) {
  const days = useMemo(() => [...new Set(data.matches.map((m) => localDay(m.kickoff)))].sort(), [data.matches]);
  const [day, setDay] = useState(() => (days.includes(data.today) ? data.today : days[0]));
  const [comp, setComp] = useState<string>('ALL');
  const inDay = data.matches.filter((m) => localDay(m.kickoff) === day);
  const comps = [...new Map(inDay.map((m) => [m.comp, { id: m.comp, name: m.compName, color: m.compColor }])).values()];
  const shown = inDay.filter((m) => comp === 'ALL' || m.comp === comp);
  const groups = comps.filter((c) => comp === 'ALL' || c.id === comp).map((c) => ({ c, list: shown.filter((m) => m.comp === c.id) }));

  return (
    <>
      <div className="page-head">
        <h1>Partidos</h1>
        <p className="sec-sub">Probabilidades de cada resultado: <b>1</b> gana el local, <b>X</b> empate, <b>2</b> gana el visitante. Toca un partido para ver por qué.</p>
      </div>
      {!days.length ? <Empty icon="📅">No hay partidos de las competiciones que seguimos en los próximos dos días.</Empty> : <>
        <div className="tabs" role="tablist">
          {days.map((d) => <button key={d} role="tab" aria-selected={d === day} className={d === day ? 'on' : ''} onClick={() => { setDay(d); setComp('ALL'); }}>{dayTitle(d, data.today).split(',')[0]}<small>{new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</small></button>)}
        </div>
        {comps.length > 1 && (
          <div className="chips-row">
            <button className={`fchip${comp === 'ALL' ? ' on' : ''}`} onClick={() => setComp('ALL')}>Todas</button>
            {comps.map((c) => <button key={c.id} className={`fchip${comp === c.id ? ' on' : ''}`} onClick={() => setComp(c.id)}><span className="comp-dot" style={{ background: c.color }} />{c.name}</button>)}
          </div>
        )}
        {groups.map(({ c, list }) => (
          <div key={c.id} className="mgroup">
            <h3 className="mgroup-h"><span className="comp-dot" style={{ background: c.color }} />{c.name}</h3>
            <div className="mlist">{list.map((m) => <MatchRow key={m.id} m={m} />)}</div>
          </div>
        ))}
      </>}
    </>
  );
}

function TeamHead({ t, side }: { t: PubTeam; side: string }) {
  return (
    <div className="th">
      <Crest team={t} size={56} />
      <b>{t.name}</b>
      <span className="muted small">{side}{t.rank ? ` · ${t.rank}.º en liga` : ''}</span>
      <FormDots form={t.form} />
    </div>
  );
}

export function MatchDetail({ data, id }: { data: PublicData; id: string }) {
  const m = data.matches.find((x) => x.id === id);
  if (!m) return <Empty icon="🔎">Este partido ya no está en la lista (solo mostramos los de hoy y mañana). <a href="#/partidos">Ver partidos</a></Empty>;
  const st = statusText(m);
  const labels: [string, string, string] = [m.home.short, 'Empate', m.away.short];
  return (
    <>
      <a className="back" href="#/partidos">← Partidos</a>
      <div className="match-hero">
        <div className="mh-comp"><span className="comp-dot" style={{ background: m.compColor }} />{m.compName} · {dayTitle(localDay(m.kickoff), data.today)}</div>
        <div className="mh-teams">
          <TeamHead t={m.home} side="Local" />
          <div className={`mh-score${m.status === 'en_juego' ? ' live' : ''}`}><b>{st.main}</b>{st.sub && <span>{st.sub}</span>}</div>
          <TeamHead t={m.away} side="Visitante" />
        </div>
        {m.probs && <ProbBar probs={m.probs} fav={m.read.favorite} labels={labels} />}
      </div>

      <Section title="Nuestra lectura">
        <div className="card">
          <p className="read-text">{m.read.text}</p>
          {m.read.reasons.length > 0 && <ul className="reasons">{m.read.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        </div>
      </Section>

      {m.value && (
        <div className="value-box">
          <span className="chip chip-good">Apuesta con valor</span>
          <div><b>{m.value.label}</b> a cuota <b>{odds(m.value.odds)}</b></div>
          <p className="small">Estimamos que ocurre el {pct(m.value.prob)} de las veces ({oneIn(m.value.prob)}), más de lo que indica la cuota. Es la apuesta que más sentido tiene a largo plazo, no una apuesta segura.</p>
        </div>
      )}

      <div className="grid-2">
        {m.books.length > 0 && (
          <Section title="Cuotas orientativas" sub="Lo que pagan algunas casas por cada euro apostado. Pueden haber cambiado.">
            <table className="otable">
              <thead><tr><th>Casa</th><th>1</th><th>X</th><th>2</th></tr></thead>
              <tbody>
                {m.books.map((b) => <tr key={b.name}><td>{b.name}</td><td>{b.H ? odds(b.H) : '—'}</td><td>{b.D ? odds(b.D) : '—'}</td><td>{b.A ? odds(b.A) : '—'}</td></tr>)}
              </tbody>
            </table>
          </Section>
        )}
        {m.goals && (
          <Section title="Goles">
            <div className="kv">
              <div><span>Goles esperados</span><b>{m.goals.xgHome.toFixed(1).replace('.', ',')} - {m.goals.xgAway.toFixed(1).replace('.', ',')}</b></div>
              {m.goals.over25 !== undefined && <div><span>Más de 2,5 goles</span><b>{pct(m.goals.over25)}</b></div>}
              {m.goals.btts !== undefined && <div><span>Marcan los dos equipos</span><b>{pct(m.goals.btts)}</b></div>}
            </div>
          </Section>
        )}
      </div>

      <Section title="Bajas y dudas">
        <div className="grid-2 tight">
          {(['home', 'away'] as const).map((side) => (
            <div key={side} className="card">
              <h4>{(side === 'home' ? m.home : m.away).name}</h4>
              {m.absences[side].length ? (
                <ul className="abs">{m.absences[side].map((a, i) => <li key={i}><span className={`tag ${a.status === 'baja' ? 'tag-out' : 'tag-doubt'}`}>{a.status === 'baja' ? 'Baja' : 'Duda'}</span>{a.name}<span className="muted small">{a.why && a.why !== 'Duda' ? ` · ${a.why}` : ''}</span></li>)}</ul>
              ) : <p className="muted small">Sin bajas conocidas.</p>}
            </div>
          ))}
        </div>
      </Section>

      {(m.lineups?.home || m.lineups?.away) && (
        <Section title="Alineaciones" sub="Las oficiales se publican unos 60 minutos antes del partido.">
          <div className="grid-2 tight">
            {(['home', 'away'] as const).map((side) => {
              const l = m.lineups?.[side];
              return (
                <div key={side} className="card">
                  <h4>{(side === 'home' ? m.home : m.away).name} {l?.formation && <span className="muted">· {l.formation}</span>}</h4>
                  {l ? <>
                    <span className={`tag ${l.confirmed ? 'tag-ok' : 'tag-doubt'}`}>{l.confirmed ? 'Confirmada' : 'Probable'}</span>
                    <ol className="xi">{l.players.map((p, i) => <li key={i}>{p}</li>)}</ol>
                  </> : <p className="muted small">Aún no publicada.</p>}
                </div>
              );
            })}
          </div>
        </Section>
      )}
    </>
  );
}

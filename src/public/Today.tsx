// Portada: las apuestas del día, los favoritos más claros y el resumen de ayer.
import type { PubMatch, PublicData } from './data';
import { dayTitle, eur, localDay, pct, time } from './format';
import { BetCard, Crest, Empty, Section } from './ui';

function favOf(m: PubMatch) {
  if (!m.probs) return undefined;
  const o = m.probs.H >= m.probs.A ? 'H' : 'A';
  return { o, p: m.probs[o], team: o === 'H' ? m.home : m.away };
}

export function Today({ data }: { data: PublicData }) {
  const now = Date.now();
  const bets = data.bets.filter((b) => b.day === data.today);
  const single = bets.find((b) => b.kind === 'simple');
  const combos = bets.filter((b) => b.kind === 'combinada');
  const yesterday = localDay(new Date(new Date(`${data.today}T12:00:00`).getTime() - 86400e3).toISOString());
  // «Ayer» con lo mismo que cuenta el balance: la simple y las combinadas ≈2 y ≈5
  const yBets = data.bets.filter((b) => b.day === yesterday && b.result !== 'pendiente' && b.counts !== false);
  const yWon = yBets.filter((b) => b.result === 'ganada').length;
  const yProfit = yBets.reduce((s, b) => s + b.profit, 0);
  const todayMatches = data.matches.filter((m) => localDay(m.kickoff) === data.today);
  const upcoming = data.matches.filter((m) => m.status === 'programado' && new Date(m.kickoff).getTime() > now);
  const clear = upcoming.map((m) => ({ m, f: favOf(m) })).filter((x) => x.f && x.f.p >= 0.5).sort((a, b) => b.f!.p - a.f!.p).slice(0, 4);
  const hour = new Date().getHours();

  return (
    <>
      <div className="hero">
        <div>
          <p className="eyebrow">{dayTitle(data.today, data.today)}</p>
          <h1>Las apuestas del día, explicadas</h1>
          <p className="hero-sub">Cada mañana analizamos los partidos con estadística y las cuotas de varias casas, y elegimos una apuesta simple y varias combinadas. Te decimos <b>qué probabilidad real tienen</b> y <b>por qué</b>, sin promesas.</p>
        </div>
        <div className="hero-stats">
          <div><b>{todayMatches.length}</b><span>partidos hoy</span></div>
          <div><b>{bets.length}</b><span>apuestas del día</span></div>
          {yBets.length > 0 && <div><b>{yWon}/{yBets.length}</b><span>acertadas ayer</span></div>}
        </div>
      </div>

      {bets.length === 0 ? (
        <Empty icon="⏰">
          {hour < data.pickHour
            ? <>Las apuestas de hoy se publican a partir de las <b>{data.pickHour}:00</b>. Mientras tanto, mira los <a href="#/partidos">partidos</a> o cómo nos fue <a href="#/resultados">en días anteriores</a>.</>
            : todayMatches.length
              ? <>Estamos eligiendo las apuestas de hoy: aparecerán en la próxima actualización (en menos de 15 minutos).</>
              : <>Hoy no hay partidos de las competiciones que seguimos. Vuelve mañana.</>}
        </Empty>
      ) : (
        <>
          {single && (
            <Section title="La apuesta del día" sub="Una apuesta simple: el pronóstico más seguro que encontramos hoy con una cuota razonable.">
              <BetCard bet={single} big />
            </Section>
          )}
          {combos.length > 0 && (
            <Section title="Combinadas del día" sub={<>Varias selecciones en una sola apuesta: se cobra más, pero <b>hay que acertar todas</b>. Cuanto más alta la cuota, menos probable.</>}>
              <div className="grid-bets">
                {combos.map((b) => <BetCard key={b.slot} bet={b} />)}
              </div>
            </Section>
          )}
          {data.missingToday.length > 0 && (
            <p className="note">Hoy no publicamos: {data.missingToday.map((m) => m.title.replace('Combinada cuota ', 'la combinada ')).join(', ')}. No había suficientes partidos con garantías y preferimos no forzarlo.</p>
          )}
        </>
      )}

      {clear.length > 0 && (
        <Section title="Los favoritos más claros" sub="Partidos de hoy y mañana en los que un equipo tiene más opciones." right={<a className="more" href="#/partidos">Todos los partidos →</a>}>
          <div className="grid-fav">
            {clear.map(({ m, f }) => (
              <a key={m.id} className="fav" href={`#/partido/${encodeURIComponent(m.id)}`}>
                <div className="fav-top"><span className="comp-dot" style={{ background: m.compColor }} />{m.compName} · {dayTitle(localDay(m.kickoff), data.today).split(',')[0]} {time(m.kickoff)}</div>
                <div className="fav-team"><Crest team={f!.team} size={34} /><div><b>{f!.team.name}</b><span>gana el {pct(f!.p)} de las veces</span></div></div>
                <div className="fav-vs">contra {(f!.o === 'H' ? m.away : m.home).name}</div>
              </a>
            ))}
          </div>
        </Section>
      )}

      {yBets.length > 0 && (
        <a className="yesterday" href="#/resultados">
          <span>Ayer acertamos <b>{yWon} de {yBets.length}</b> apuestas · balance <b className={yProfit >= 0 ? 'pos' : 'neg'}>{eur(yProfit, true)}</b> (dinero ficticio)</span>
          <span className="more">Ver resultados →</span>
        </a>
      )}

      <a className="learn-cta" href="#/aprende">
        <span className="learn-ico" aria-hidden="true">🎓</span>
        <span><b>¿Empiezas en esto de las apuestas?</b><br />Qué es una cuota, por qué las combinadas son más difíciles y cuánto apostar sin complicarte.</span>
        <span className="more">Aprende →</span>
      </a>
    </>
  );
}

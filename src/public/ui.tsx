// Piezas visuales de la web pública.
import { useState, type ReactNode } from 'react';
import type { Form, Outcome, PubBet, PubTeam, Result, Tier } from './data';
import { eur, initials, odds, oneIn, pct, time } from './format';
import { betKey, myProfit, parseNum, removeMyBet, saveMyBet, useMyBets } from './mine';

export function Crest({ team, size = 28 }: { team: PubTeam; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (team.crest && !broken) return <img className="crest" src={team.crest} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(true)} />;
  return <span className="crest crest-txt" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">{initials(team.name)}</span>;
}

export function FormDots({ form }: { form: Form[] }) {
  if (!form.length) return null;
  const title: Record<Form, string> = { V: 'Victoria', E: 'Empate', D: 'Derrota' };
  return (
    <span className="form" aria-label={`Últimos partidos: ${form.map((f) => title[f]).join(', ')}`}>
      {form.map((f, i) => <span key={i} className={`fd fd-${f}`} title={title[f]}>{f}</span>)}
    </span>
  );
}

/** Barra de probabilidades local · empate · visitante. */
export function ProbBar({ probs, fav, labels }: { probs: Record<Outcome, number>; fav?: Outcome; labels?: [string, string, string] }) {
  const k: Outcome[] = ['H', 'D', 'A'];
  const names = labels ?? ['Local', 'Empate', 'Visitante'];
  return (
    <div className="pbar-wrap">
      <div className="pbar" role="img" aria-label={k.map((o, i) => `${names[i]} ${pct(probs[o])}`).join(', ')}>
        {k.map((o) => <span key={o} className={`pseg pseg-${o}${fav === o ? ' on' : ''}`} style={{ width: `${Math.max(probs[o] * 100, 4)}%` }} />)}
      </div>
      <div className="pbar-legend">
        {k.map((o, i) => <span key={o} className={fav === o ? 'on' : ''}><b>{pct(probs[o])}</b> {names[i]}</span>)}
      </div>
    </div>
  );
}

export const TIER: Record<Tier, { text: string; cls: string; help: string }> = {
  normal: { text: 'Selección fuerte', cls: 'chip-good', help: 'Pasa todos nuestros filtros de calidad y valor.' },
  sensata: { text: 'Selección razonable', cls: 'chip-mid', help: 'Favoritos en los que las casas y nuestro modelo coinciden, aunque no tienen valor añadido.' },
  forzada: { text: 'Confianza baja', cls: 'chip-low', help: 'Ninguna opción pasaba todos los filtros hoy; publicamos la más probable igualmente para mantener el seguimiento.' },
};

export function ResultMark({ r }: { r?: Result }) {
  if (!r || r === 'pendiente') return <span className="rm rm-p" title="Pendiente">•</span>;
  if (r === 'ganada') return <span className="rm rm-w" title="Acertada">✓</span>;
  if (r === 'perdida') return <span className="rm rm-l" title="Fallada">✗</span>;
  return <span className="rm rm-v" title="Nula (se devuelve)">–</span>;
}

export function ProbMeter({ p }: { p: number }) {
  return (
    <div className="meter" role="img" aria-label={`Probabilidad estimada ${pct(p)}`}>
      <span style={{ width: `${Math.min(100, Math.max(3, p * 100))}%` }} className={p >= 0.55 ? 'm-hi' : p >= 0.3 ? 'm-mid' : 'm-lo'} />
    </div>
  );
}

/** Tarjeta de una apuesta del día (simple o combinada). */
/** ¿La apuesta lleva alguna cuota aproximada? */
export const hasEst = (b: PubBet) => b.legs.some((l) => l.est);
const EST_HELP = 'Cuota aproximada: Winamax no la publica en nuestras fuentes; la calculamos con nuestra probabilidad y el margen habitual de la casa. Compruébala antes de apostar.';

export function BetCard({ bet, big = false, showStake = true }: { bet: PubBet; big?: boolean; showStake?: boolean }) {
  const t = TIER[bet.tier];
  const settled = bet.result !== 'pendiente';
  const est = hasEst(bet);
  return (
    <article className={`bet${big ? ' bet-big' : ''}${settled ? ` bet-${bet.result}` : ''}`}>
      <header className="bet-head">
        <div>
          <div className="bet-title">{bet.title}</div>
          <span className={`chip ${t.cls}`} title={t.help}>{t.text}</span>
        </div>
        <div className="bet-odds">
          <span className="lbl">{est ? 'Cuota aprox.' : 'Cuota'}</span>
          <b title={est ? EST_HELP : undefined}>{est ? '≈' : ''}{odds(bet.odds)}</b>
        </div>
      </header>
      <ul className="legs">
        {bet.legs.map((l, i) => (
          <li key={i}>
            <ResultMark r={bet.legs.length > 1 || settled ? l.result ?? (settled ? bet.result : 'pendiente') : undefined} />
            <div className="leg-main">
              <div className="leg-pick">{l.pick}{bet.legs.length > 1 && <span className={`leg-odds${l.est ? ' est' : ''}`} title={l.est ? EST_HELP : undefined}>{l.est ? '≈' : ''}{odds(l.odds)}</span>}</div>
              <div className="leg-meta">{l.match} · {l.comp} · {time(l.kickoff)}{l.score ? ` · ${l.score}` : ''}</div>
            </div>
          </li>
        ))}
      </ul>
      <footer className="bet-foot">
        <div className="bet-prob">
          <ProbMeter p={bet.prob} />
          <span>Probabilidad estimada <b>{pct(bet.prob)}</b> · acierta {oneIn(bet.prob)}</span>
        </div>
        {showStake && (
          <div className="bet-stake">
            {settled ? <>
              <span className={`res res-${bet.result}`}>{bet.result === 'ganada' ? 'Acertada' : bet.result === 'perdida' ? 'Fallada' : 'Nula'}</span>
              <span className={bet.profit > 0 ? 'pos' : bet.profit < 0 ? 'neg' : ''}>{bet.profit > 0 ? '+' : ''}{bet.profit.toFixed(2).replace('.', ',')} €</span>
            </> : <span className="muted">{bet.counts === false ? 'Fuera del balance de la web (solo cuentan la simple, la ≈2 y la ≈5)' : `Seguimiento de la web: ${bet.stake} € ficticios`}</span>}
          </div>
        )}
        {est && !settled && <p className="est-note">≈ Cuota aproximada: compruébala en Winamax antes de apostar.</p>}
        <MineControl bet={bet} />
      </footer>
    </article>
  );
}

export function Section({ title, sub, right, children }: { title: string; sub?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="sec">
      <div className="sec-head">
        <div><h2>{title}</h2>{sub && <p className="sec-sub">{sub}</p>}</div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Empty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="empty"><span className="empty-ico" aria-hidden="true">{icon}</span><div>{children}</div></div>;
}

/** «La he apostado»: apunta una apuesta de la web en «Mis apuestas» con el dinero y la cuota del usuario. */
export function MineControl({ bet, compact = false }: { bet: PubBet; compact?: boolean }) {
  const mine = useMyBets().find((m) => m.key === betKey(bet));
  const [open, setOpen] = useState(false);
  const [stake, setStake] = useState('');
  const [odd, setOdd] = useState('');
  const [err, setErr] = useState('');

  const start = () => {
    setStake(mine ? String(mine.stake).replace('.', ',') : '');
    setOdd(odds(mine ? mine.odds : bet.odds));
    setErr('');
    setOpen(true);
  };
  const save = () => {
    const s = parseNum(stake), o = parseNum(odd);
    if (!(s > 0) || s > 100000) return setErr('Escribe cuánto has apostado (por ejemplo 5 o 2,50).');
    if (!(o > 1) || o > 10000) return setErr('La cuota tiene que ser mayor que 1 (por ejemplo 1,85).');
    saveMyBet(bet, s, o);
    setOpen(false);
  };

  if (open) {
    return (
      <form className={`mine-form${compact ? ' compact' : ''}`} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>
          <span>He apostado</span>
          <span className="inp"><input inputMode="decimal" autoFocus placeholder="10" value={stake} onChange={(e) => setStake(e.target.value)} aria-label="Dinero apostado en euros" /><i>€</i></span>
        </label>
        <label>
          <span>A cuota</span>
          <span className="inp"><input inputMode="decimal" value={odd} onChange={(e) => setOdd(e.target.value)} aria-label="Cuota que te dio tu casa" /></span>
        </label>
        <div className="mine-actions">
          <button type="submit" className="btn-s primary">Guardar</button>
          <button type="button" className="btn-s" onClick={() => setOpen(false)}>Cancelar</button>
        </div>
        {err ? <p className="mine-err">{err}</p> : <p className="mine-hint">{hasEst(bet) ? 'Esta apuesta lleva cuotas aproximadas: pon la cuota total que te haya dado tu casa.' : 'Si tu casa te dio otra cuota, cámbiala.'}</p>}
      </form>
    );
  }
  if (mine) {
    const p = myProfit(mine);
    return (
      <div className={`mine-on${compact ? ' compact' : ''}`}>
        <span className="mine-tick" aria-hidden="true">✓</span>
        <span className="mine-txt">Apostaste <b>{eur(mine.stake)}</b> a {odds(mine.odds)}{mine.result === 'pendiente' ? <> · cobrarías <b>{eur(mine.stake * mine.odds)}</b></> : <> · <b className={p > 0 ? 'pos' : p < 0 ? 'neg' : ''}>{eur(p, true)}</b></>}</span>
        <button type="button" className="link" onClick={start}>Editar</button>
        <button type="button" className="link danger" onClick={() => { if (confirm(`¿Quitar «${bet.title}» de tus apuestas?`)) removeMyBet(mine.key); }}>Quitar</button>
      </div>
    );
  }
  return <button type="button" className={`mine-add${compact ? ' compact' : ''}`} onClick={start}>＋ La he apostado</button>;
}

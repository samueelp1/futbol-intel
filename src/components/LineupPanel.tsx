// Alineación de un equipo en un partido: estado (confirmada / probable / sin publicar), última consulta a la API
// y formulario para pegar el XI a mano cuando sale antes en la web del club que en API-Football.
import { useState } from 'react';
import { READ_ONLY } from '../env';
import { useApp } from '../state/store';
import type { Fixture } from '../types';
import { Ago } from './refresh';
import { SourceLine, fmtTime } from './ui';

export function LineupStatusLine({ fx }: { fx: Fixture }) {
  const both = fx.lineups?.home.status === 'confirmada' && fx.lineups?.away.status === 'confirmada';
  const mins = (new Date(fx.kickoff).getTime() - Date.now()) / 60e3;
  if (both) return <span className="badge b-alta">XI confirmados</span>;
  if (!fx.lineupCheck) return <span className="tiny muted">Alineaciones: se empiezan a consultar 75 min antes del inicio ({fmtTime(new Date(new Date(fx.kickoff).getTime() - 75 * 60e3).toISOString())}).</span>;
  return (
    <span className="tiny muted">
      Alineaciones: última consulta a API-Football <Ago iso={fx.lineupCheck.at} /> · {fx.lineupCheck.found ? 'publicadas' : 'aún no publicadas'}
      {!fx.lineupCheck.found && mins > -10 && ' (suele publicarlas 20-40 min antes del inicio; puedes pegarlas tú si ya han salido)'}
    </span>
  );
}

export function LineupPanel({ fx, side }: { fx: Fixture; side: 'home' | 'away' }) {
  const { ds, saveLineup, refreshing } = useApp();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [formation, setFormation] = useState('');
  const [err, setErr] = useState<string>();
  if (!ds) return null;
  const lu = fx.lineups?.[side];
  const team = ds.teams[side === 'home' ? fx.homeId : fx.awayId];
  const name = (x: string) => ds.players.find((p) => p.id === x)?.name ?? x;
  const isManual = lu?.source?.name.startsWith('Introducida a mano');
  const canEdit = ds.mode === 'live' && !READ_ONLY && fx.status !== 'finalizado';
  // Acepta un jugador por línea o separados por comas/puntos y comas; quita dorsales y posiciones al principio
  const parse = (t: string) => t.split(/[\n,;]+/).map((x) => x.replace(/^\s*(\d+[.)-]?|POR|DEF|MED|DEL|GK|DF|MF|FW)\s+/i, '').trim()).filter(Boolean);
  const save = async (starters: string[]) => {
    setErr(undefined);
    if (starters.length && starters.length !== 11) { setErr(`Un XI tiene 11 jugadores: has puesto ${starters.length}.`); return; }
    try {
      await saveLineup(fx.id, side, starters, formation);
      setEditing(false);
      setText('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="small">
      <b>{team?.name}</b>:{' '}
      {lu?.status === 'confirmada' ? <span className={`badge ${isManual ? 'b-media' : 'b-alta'}`}>{isManual ? 'Confirmada (a mano)' : 'Confirmada'}</span>
        : lu?.status === 'probable' ? <span className="badge b-media">Probable</span>
        : <span className="badge b-neutral">Sin publicar</span>}{' '}
      {lu?.formation && <span className="mono">{lu.formation}</span>}
      {lu && lu.status !== 'sin_datos' && <div style={{ marginTop: 4 }}>{lu.starters.length ? lu.starters.map(name).join(', ') : <span className="muted">Jugadores no detallados</span>}</div>}
      {lu?.source && lu.status !== 'sin_datos' && <SourceLine s={lu.source} />}
      {canEdit && !editing && (lu?.status !== 'confirmada' || isManual) && (
        <div className="row gap-s" style={{ marginTop: 6 }}>
          <button className="btn sm" onClick={() => { setEditing(true); setText(isManual ? lu!.starters.join('\n') : ''); setFormation(lu?.formation ?? ''); }}>{isManual ? 'Editar XI' : 'Pegar XI a mano'}</button>
          {isManual && <button className="btn sm ghost" disabled={!!refreshing} onClick={() => save([])}>Quitar XI manual</button>}
        </div>
      )}
      {editing && (
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <label htmlFor={`xi-${fx.id}-${side}`} className="tiny muted">Los 11 titulares de {team?.name}, uno por línea o separados por comas (vale con el apellido):</label>
          <textarea id={`xi-${fx.id}-${side}`} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Courtois\nCarvajal\nMilitão\n…'}
            style={{ width: '100%', background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 8, padding: 8, font: 'inherit' }} />
          <div className="row gap-s">
            <input aria-label="Sistema" placeholder="Sistema (opcional, p. ej. 4-3-3)" value={formation} onChange={(e) => setFormation(e.target.value)} style={{ width: 190 }} />
            <span className="tiny muted">{parse(text).length}/11 jugadores</span>
          </div>
          {err && <div className="small" style={{ color: 'var(--bad)' }}>{err}</div>}
          <div className="row gap-s">
            <button className="btn sm primary" disabled={!!refreshing} onClick={() => save(parse(text))}>{refreshing ? 'Recalculando…' : 'Guardar y recalcular'}</button>
            <button className="btn sm ghost" onClick={() => { setEditing(false); setErr(undefined); }}>Cancelar</button>
          </div>
          <div className="tiny muted">Se marcará como «introducida a mano» (no verificada). Cuando API-Football publique el XI oficial, se usará el suyo.</div>
        </div>
      )}
    </div>
  );
}

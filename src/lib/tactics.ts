// Análisis táctico: cruce de perfiles de juego y su traducción a mercados.
import type { Dataset, TacticalProfile } from '../types';
import type { MarketSelection, MatchModel } from './model';

export interface TacticalReport {
  available: boolean;
  clashes: { title: string; text: string; markets: string[] }[];
  matchups: string[];
  summary: string;
}

export function tacticalReport(m: MatchModel, ds: Dataset): TacticalReport {
  const ht = ds.teams[m.fixture.homeId];
  const at = ds.teams[m.fixture.awayId];
  const h = ht?.tactics;
  const a = at?.tactics;
  if (!h || !a)
    return {
      available: false, clashes: [], matchups: [],
      summary: 'No hay perfil táctico disponible en las fuentes conectadas (requiere datos de eventos: PPDA, altura de bloque, mapas de pase). No se generan conclusiones tácticas para no inventarlas.',
    };
  const clashes: TacticalReport['clashes'] = [];
  const pair = (x: TacticalProfile, y: TacticalProfile, xn: string, yn: string) => {
    if (x.pressing >= 65 && y.buildUp === 'corto')
      clashes.push({ title: `Presión alta de ${xn} vs salida en corto de ${yn}`, text: `${xn} presiona con intensidad (${x.pressing}/100) y ${yn} intenta salir jugando. Aumenta la probabilidad de robos altos y ocasiones claras para ${xn}, pero también de espacios a la espalda si ${yn} supera la primera línea.`, markets: ['Goles de ' + xn, 'Tiros a puerta', 'Ambos marcan'] });
    if (x.transitions >= 65 && y.blockHeight === 'alto')
      clashes.push({ title: `Transiciones de ${xn} contra bloque alto de ${yn}`, text: `${yn} defiende adelantado y ${xn} es peligroso al contraataque (${x.transitions}/100). Escenario favorable a ocasiones de calidad para ${xn}.`, markets: [`${xn} marca`, 'Over goles'] });
    if (x.widePlay >= 65 && y.vulnerabilities.some((v) => v.toLowerCase().includes('banda')))
      clashes.push({ title: `Juego por bandas de ${xn}`, text: `${xn} ataca mucho por fuera (${x.widePlay}/100) y ${yn} sufre en las bandas. Suele traducirse en centros y córneres.`, markets: [`Córneres ${xn}`, 'Córneres totales'] });
    if (x.setPieceThreat >= 65 && y.setPieceVulnerability >= 55)
      clashes.push({ title: `Balón parado: ${xn} amenaza, ${yn} sufre`, text: `Amenaza a balón parado de ${xn} (${x.setPieceThreat}/100) frente a una defensa vulnerable en estas acciones (${y.setPieceVulnerability}/100). Relevante para goleadores de cabeza y córneres.`, markets: ['Goleador (centrales/rematadores)', 'Córneres'] });
  };
  pair(h, a, ht.short, at.short);
  pair(a, h, at.short, ht.short);
  if (h.possession >= 60 && a.blockHeight === 'bajo')
    clashes.push({ title: `${ht.short} con balón contra bloque bajo de ${at.short}`, text: `Guion probable de ataque posicional largo de ${ht.short} contra repliegue. Tiende a generar muchos córneres y tiros lejanos, pero menos ocasiones claras de lo que sugiere la posesión.`, markets: ['Córneres local', 'Under goles (si no hay gol temprano)', 'Tiros totales'] });
  if (a.possession >= 60 && h.blockHeight === 'bajo')
    clashes.push({ title: `${at.short} con balón contra bloque bajo de ${ht.short}`, text: `El visitante tendrá la pelota; ${ht.short} esperará atrás. Riesgo de partido cerrado.`, markets: ['Under goles', 'Córneres visitante'] });
  if (h.pressing >= 65 && a.pressing >= 65)
    clashes.push({ title: 'Dos equipos de presión alta', text: 'Partido de ritmo alto, muchas faltas tácticas y transiciones. Suele elevar faltas y tarjetas.', markets: ['Tarjetas', 'Faltas', 'Ambos marcan'] });
  if (h.possession >= 58 && a.possession >= 58)
    clashes.push({ title: 'Dos equipos que quieren la pelota', text: 'Estilos incompatibles: uno de los dos tendrá que renunciar a su plan. La adaptación del entrenador es una fuente de incertidumbre.', markets: ['1X2 (incertidumbre)', 'Córneres'] });
  const matchups = [
    `${ht.short} (${h.formation}) vs ${at.short} (${a.formation}).`,
    ...h.strengths.slice(0, 2).map((s) => `${ht.short}: ${s}.`),
    ...a.vulnerabilities.slice(0, 2).map((s) => `${at.short} vulnerable: ${s}.`),
    ...a.strengths.slice(0, 2).map((s) => `${at.short}: ${s}.`),
    ...h.vulnerabilities.slice(0, 2).map((s) => `${ht.short} vulnerable: ${s}.`),
  ];
  const summary = `${h.coach} (${ht.short}) propone ${h.formation} con bloque ${h.blockHeight} y presión ${h.pressing}/100; ${a.coach} (${at.short}) responde con ${a.formation}, bloque ${a.blockHeight} y presión ${a.pressing}/100. ${clashes.length ? `Se detectan ${clashes.length} cruces tácticos relevantes.` : 'No se detectan cruces tácticos que alteren claramente la estimación estadística.'}`;
  return { available: true, clashes, matchups, summary };
}

export function tacticalNotesForSelection(s: MarketSelection, m: MatchModel, ds: Dataset): { text: string; pro?: string; con?: string } {
  const ht = ds.teams[m.fixture.homeId];
  const at = ds.teams[m.fixture.awayId];
  const h = ht?.tactics;
  const a = at?.tactics;
  if (!h || !a) return { text: 'Sin perfil táctico conectado: la justificación es solo estadística y contextual.' };
  const over = s.id.endsWith(':O') || s.id === 'BTTS:Y';
  switch (s.group) {
    case 'goles': {
      const open = (h.transitions + a.transitions) / 2 > 60 || h.blockHeight === 'alto' || a.blockHeight === 'alto';
      const closed = h.blockHeight === 'bajo' || a.blockHeight === 'bajo';
      const text = `${ht.short} juega con bloque ${h.blockHeight} y ${a.coach} con bloque ${a.blockHeight}; transiciones ${h.transitions}/${a.transitions}. ${open ? 'Hay espacios para correr: partido potencialmente abierto.' : closed ? 'Al menos un equipo se repliega: menos espacios.' : 'Planteamientos equilibrados.'}`;
      return { text, pro: over && open ? 'Contexto táctico abierto (transiciones/bloques altos).' : !over && closed ? 'Contexto táctico cerrado (bloque bajo).' : undefined, con: over && closed ? 'Un bloque bajo puede cerrar el partido.' : !over && open ? 'El contexto táctico favorece un partido abierto.' : undefined };
    }
    case 'corneres': {
      const wide = (h.widePlay + a.widePlay) / 2;
      return { text: `Juego por bandas ${h.widePlay}/${a.widePlay}, posesión ${h.possession}/${a.possession} %. ${wide > 60 ? 'Mucho juego exterior y centros: favorece córneres.' : 'Juego más interior: menos córneres.'}`, pro: over && wide > 60 ? 'Mucho juego por bandas en ambos equipos.' : undefined, con: over && wide < 45 ? 'Ambos equipos atacan poco por fuera.' : undefined };
    }
    case 'tarjetas': {
      const intense = (h.pressing + a.pressing) / 2;
      return { text: `Intensidad de presión ${h.pressing}/${a.pressing}. ${intense > 62 ? 'Presión alta → más faltas tácticas para cortar transiciones.' : 'Ritmo de presión moderado.'}`, pro: over && intense > 62 ? 'Presión alta en ambos equipos (faltas tácticas).' : undefined };
    }
    case 'resultado': {
      const r = tacticalReport(m, ds);
      return { text: r.summary };
    }
    case 'jugadores': {
      const p = ds.players.find((x) => x.id === s.playerId);
      const opp = p?.teamId === m.fixture.homeId ? a : h;
      return { text: `${p?.name} (${p?.role ?? p?.position}) frente a un rival con bloque ${opp.blockHeight} y vulnerabilidades: ${opp.vulnerabilities.join(', ') || '—'}.` };
    }
  }
  return { text: '' };
}

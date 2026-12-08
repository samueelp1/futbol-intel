import { Ago, triggerLabel } from '../components/refresh';
import { READ_ONLY } from '../env';
import { Card, Kpi, SourceLine, fmtDateTime } from '../components/ui';
import { COMPETITIONS, COMPETITION_IDS } from '../types';
import { useApp } from '../state/store';
import type { Coverage } from '../types';

const PRIORITY = [
  { n: 'football-data.co.uk', u: 'https://www.football-data.co.uk', s: 'CONECTADO (gratis, sin clave): tiros, tiros a puerta, córneres, faltas y tarjetas de cada partido de las 5 ligas; árbitros y designaciones de las ligas inglesas. Se actualiza ~2 veces por semana.' },
  { n: 'Fantasy Premier League', u: 'https://fantasy.premierleague.com', s: 'CONECTADO (gratis, sin clave): jugadores de la Premier (minutos, titularidades, goles, xG, asistencias, xA, tarjetas, paradas), registro partido a partido y bajas oficiales con probabilidad de jugar.' },
  { n: 'premierleague.com', u: 'https://www.premierleague.com/stats', s: 'CONECTADO (gratis, sin clave; API de la propia web, no documentada): tiros (bloqueados incluidos), tiros a puerta y faltas de cada jugador de la Premier. Si falla, última copia guardada con aviso.' },
  { n: 'laliga.com', u: 'https://www.laliga.com/estadisticas-avanzadas', s: 'CONECTADO (gratis; API de la propia web con su clave pública, no documentada): datos Opta de cada jugador de LaLiga (minutos, titularidades, goles, asistencias, tiros con bloqueados, tiros a puerta, faltas, tarjetas). El registro partido a partido se construye comparando los totales tras cada jornada.' },
  { n: 'legaseriea.it', u: 'https://www.legaseriea.it/serie-a/statistiche/giocatori', s: 'CONECTADO (gratis, sin clave; API de la propia web, no documentada): datos Opta de cada jugador de la Serie A, con xG. Registro partido a partido por diferencias entre jornadas, como LaLiga.' },
  { n: 'football-data.co.uk (cuotas bet365 y bwin)', u: 'https://www.football-data.co.uk/matches.php', s: 'CONECTADO (gratis): cuotas prepartido de bet365 y bwin (1X2), y de bet365 en más/menos 2,5 y hándicap asiático, de las 5 grandes ligas, Países Bajos, Portugal y Turquía. El archivo se publica ~2 veces por semana: comprueba la fecha antes de apostar.' },
  { n: 'API-Football (cuotas bet365 y bwin del día)', u: 'https://www.api-football.com', s: 'CONECTADO (gratis): todos los mercados de bet365/bwin de los partidos de las próximas 12 h, solo si quedan ≥ 60 de las 100 peticiones diarias (las alineaciones y lesiones tienen prioridad).' },
  { n: 'football-data.co.uk (ligas secundarias)', u: 'https://www.football-data.co.uk', s: 'CONECTADO (gratis): resultados de Noruega, Portugal, Países Bajos y Turquía (con tiros, córneres, tarjetas y xG salvo Noruega). Solo para los partidos de unos pocos equipos que completan combinadas; calendario y 1X2 de The Odds API (1 crédito por liga).' },
  { n: 'bundesliga.com / ligue1.com / uefa.com', u: 'https://www.bundesliga.com', s: 'Revisadas: la Bundesliga solo da tiros totales (sin tiros a puerta, minutos ni titularidades); la Ligue 1 no da titularidades; la UEFA tiene muy pocos partidos por jugador. No conectadas.' },
  { n: 'FBref', u: 'https://fbref.com', s: 'Sin API oficial; sus términos limitan la extracción automatizada. No conectado: consulta manual.' },
  { n: 'Understat', u: 'https://understat.com', s: 'Sin API oficial (xG). No conectado. Alternativa: plan de API-Football con estadísticas por partido.' },
  { n: 'Sofascore', u: 'https://www.sofascore.com', s: 'Sin API pública. No conectado.' },
  { n: 'FotMob', u: 'https://www.fotmob.com', s: 'Sin API pública. No conectado.' },
  { n: 'Flashscore', u: 'https://www.flashscore.es', s: 'Sin API pública. No conectado.' },
  { n: 'Transfermarkt', u: 'https://www.transfermarkt.es', s: 'Sin API pública (lesiones/valores). No conectado.' },
  { n: 'ESPN', u: 'https://www.espn.com/soccer/', s: 'Sin API documentada estable. No conectado.' },
  { n: 'UEFA / ligas oficiales', u: 'https://www.uefa.com', s: 'Webs oficiales sin API pública. Usadas indirectamente vía football-data.org.' },
  { n: 'Comunicados de clubes', u: '', s: 'Fuente definitiva para lesiones y alineaciones: no automatizable. Las bajas de agregadores se marcan como «no verificado».' },
];

const COV: { k: keyof Coverage; l: string }[] = [
  { k: 'fixtures', l: 'Calendario' }, { k: 'results', l: 'Resultados recientes' }, { k: 'standings', l: 'Clasificaciones' }, { k: 'xg', l: 'xG / xGA' },
  { k: 'advancedStats', l: 'Tiros, córneres, tarjetas, posesión por partido' }, { k: 'injuries', l: 'Lesiones y sanciones' }, { k: 'lineups', l: 'Alineaciones confirmadas' },
  { k: 'playerStats', l: 'Estadísticas de jugadores' }, { k: 'tactics', l: 'Perfiles tácticos' }, { k: 'odds', l: 'Cuotas' }, { k: 'referees', l: 'Historial de árbitros' },
];

export function Sources() {
  const { status, ds, analysis, serverOnline, mode, autoRefresh, setAutoRefresh, refresh, refreshing } = useApp();
  const sch = status?.scheduler;
  const q = status?.quotas;
  const reg = analysis?.regression;
  return (
    <div className="stack">
      <div><h1>Fuentes, modelos y limitaciones</h1><div className="muted small">Qué datos están conectados, de dónde salen, cómo se calculan las probabilidades y qué no puede hacer la aplicación.</div></div>
      {!serverOnline && !READ_ONLY && <div className="banner err small">El servidor local (/api) no responde: solo funciona el modo demo y el histórico se guarda en el navegador. Arráncalo con <code>npm run dev</code>.</div>}
      <div className="grid g2">
        <Card title="Proveedores con API (claves en el servidor, nunca en el navegador)">
          {status ? (
            <div className="tbl-wrap"><table>
              <thead><tr><th>Proveedor</th><th>Estado</th><th>Cubre</th><th>Límites</th></tr></thead>
              <tbody>{status.providers.map((p) => (
                <tr key={p.id}><td><a href={p.docs} target="_blank" rel="noreferrer">{p.name}</a><div className="tiny muted mono">{p.env}</div></td>
                  <td>{p.configured ? <span className="badge b-alta">Configurado</span> : <span className="badge b-sin">Sin clave</span>}</td>
                  <td className="small">{p.covers}</td><td className="small muted">{p.limits}</td></tr>
              ))}</tbody>
            </table></div>
          ) : <div className="muted small">Estado no disponible (servidor apagado).</div>}
          <div className="small" style={{ marginTop: 10 }}>
            Para activar el modo en vivo: copia <code>.env.example</code> a <code>.env</code>, añade las claves y reinicia <code>npm run dev</code>. Mínimo imprescindible: <code>FOOTBALL_DATA_KEY</code>.
          </div>
        </Card>
        <Card title={`Cobertura de datos (${mode === 'demo' ? 'demo: todo ficticio' : 'en vivo'})`}>
          <div className="tbl-wrap"><table><tbody>
            {COV.map((c) => <tr key={c.k}><td>{c.l}</td><td>{ds?.coverage[c.k] ? (mode === 'demo' ? <span className="badge b-demo">Ficticio</span> : <span className="badge b-alta">Conectado</span>) : <span className="badge b-sin">Pendiente de conexión</span>}</td></tr>)}
          </tbody></table></div>
        </Card>
      </div>
      {mode === 'live' && status && sch && q && (
        <Card title="Actualización de datos" right={
          <div className="row">
            {READ_ONLY ? <span className="badge b-blue">Copia de solo lectura: estado en el momento de publicarla</span> : <>
              {sch?.cloud ? <span className="badge b-blue">Automática en GitHub</span>
                : <label className="switch"><input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> Actualización automática</label>}
              <button className="btn sm" disabled={!!refreshing} onClick={() => refresh()}>{refreshing ? 'Actualizando…' : '⟳ Actualizar ahora'}</button>
            </>}
          </div>
        }>
          <div className="grid g2 small" style={{ marginBottom: 12 }}>
            <div className="stack" style={{ gap: 6 }}>
              <div><b>Cómo se actualiza.</b> El servidor guarda la última instantánea y la sirve al abrir la app (no gasta peticiones). Con la actualización automática activada, cada minuto decide qué hace falta, <b>mientras el servidor esté encendido</b> (aunque cierres la pestaña):</div>
              <ul className="clean">
                <li><b>Alineaciones:</b> cada {sch.everyMin.lineups} min para partidos que empiezan en menos de {sch.everyMin.lineupWindow} min (cada 3 min en los últimos 45), hasta que se confirman los dos XI. API-Football suele publicarlos 20-40 min antes del inicio; si salen antes en la web del club, puedes pegarlos a mano en el partido. Entonces se recalcula todo y se registra la fase «alineaciones».</li>
                <li><b>Partidos, resultados y lesiones:</b> cada {sch.everyMin.base} min (lesiones con caché de 3 h para no agotar las 100 peticiones diarias).</li>
                <li><b>Cuotas (The Odds API):</b> en fútbol solo el 1X2 de Winamax y otras casas (1 crédito por competición). Solo competiciones con partidos en las próximas 36 h, primero las que juegan antes, como mucho cada 6 h (cada 2 h si un partido empieza en menos de 3 h), nada de madrugada y solo si quedan créditos para el resto del mes.</li>
                <li><b>Histórico:</b> en cada actualización se registran las value bets nuevas y se liquidan solas las de goles/resultado al conocerse el marcador.</li>
              </ul>
              <div>Al pulsar <b>Actualizar</b> se fuerzan todas las fuentes, reutilizando lo muy reciente: cuotas &lt; 15 min, lesiones &lt; 30 min, partidos &lt; 5 min.</div>
            </div>
            <div className="stack" style={{ gap: 6 }}>
              {sch.cloud && <div><b>La actualización automática la hace GitHub</b> cada 15 min (también con el ordenador apagado). Este servidor toma los datos de GitHub al abrirse con el acceso directo y no se actualiza solo, para no gastar dos veces los mismos créditos. «Actualizar ahora» sigue funcionando a mano.</div>}
              <div>Estado: {sch.enabled ? <span className="badge b-alta">Automática activada</span> : <span className="badge b-neutral">{sch.cloud ? 'Aquí solo manual' : 'Solo manual'}</span>} · última comprobación <Ago iso={sch.lastTick} /></div>
              {sch.lastAction && <div>Última acción automática: {sch.lastAction}</div>}
              {sch.lastError && <div style={{ color: 'var(--bad)' }}>Último error: {sch.lastError}</div>}
              <div>Vigilando alineaciones: {sch.watchingLineups.length ? sch.watchingLineups.map((w) => `${w.label} (${fmtDateTime(w.kickoff)})`).join(' · ') : 'ningún partido empieza en la próxima hora'}</div>
              <div>Cuotas que se renovarían ahora: {sch.oddsDueNow.length ? sch.oddsDueNow.join(', ') : 'ninguna (recientes o sin créditos suficientes)'}</div>
              <div className="tiny muted">Datos actuales generados {ds ? fmtDateTime(ds.generatedAt) : '—'} · versión {status.version}</div>
            </div>
          </div>
          <div className="grid g4" style={{ marginBottom: 12 }}>
            <Kpi label="football-data.org" value={q.footballData.availableMinute ?? '—'} sub="peticiones libres este minuto (de 10)" />
            <Kpi label="API-Football (hoy)" value={q.apiFootball.remaining !== undefined ? `${q.apiFootball.remaining} / ${q.apiFootball.limit ?? 100}` : '—'} sub={`Con ≤ ${sch.apiFootball.reserve} solo se piden alineaciones`} />
            <Kpi label="The Odds API (mes)" value={q.odds.remaining ?? '—'} sub={`créditos · reserva ${sch.oddsBudget.reserve} para ${sch.oddsBudget.daysLeft} días · ${sch.oddsBudget.costPerComp} por competición de fútbol`} />
            <Kpi label="Antigüedad de cuotas" value={<span style={{ fontSize: 13 }}>{COMPETITION_IDS.filter((c) => q.oddsAgesMin[c] !== undefined && q.oddsAgesMin[c] !== null).map((c) => `${COMPETITIONS[c].short} ${fmtMin(q.oddsAgesMin[c]!)}`).join(' · ') || 'sin descargar'}</span>} />
          </div>
          <h4 style={{ marginBottom: 6 }}>Últimas actualizaciones</h4>
          <div className="tbl-wrap"><table>
            <thead><tr><th>Hora</th><th>Tipo</th><th>Forzado</th><th className="num">Duración</th><th>Peticiones reales</th><th className="num">Cambios</th><th className="num">Registradas</th><th className="num">Liquidadas</th><th>Estado</th></tr></thead>
            <tbody>
              {status.runs.map((r, i) => (
                <tr key={i}>
                  <td className="mono small">{fmtDateTime(r.at)}</td><td>{triggerLabel(r.trigger)}</td><td className="small">{r.forced.join(', ') || '—'}</td>
                  <td className="num mono">{(r.durationMs / 1000).toFixed(1)} s</td>
                  <td className="small">{Object.entries(r.requests).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'caché'}</td>
                  <td className="num mono">{r.changes}</td><td className="num mono">{r.recorded}</td><td className="num mono">{r.settled}</td>
                  <td>{r.ok ? (r.errors ? <span className="badge b-baja" title="Alguna petición falló; ver avisos">{r.errors} aviso(s)</span> : <span className="badge b-alta">OK</span>) : <span className="badge b-sin" title={r.error}>Error</span>}</td>
                </tr>
              ))}
              {!status.runs.length && <tr><td colSpan={9} className="muted">Aún no hay actualizaciones registradas.</td></tr>}
            </tbody>
          </table></div>
        </Card>
      )}
      <Card title="Fuentes prioritarias y estado de acceso">
        <div className="tbl-wrap"><table>
          <thead><tr><th>Fuente</th><th>Estado</th></tr></thead>
          <tbody>{PRIORITY.map((p) => <tr key={p.n}><td>{p.u ? <a href={p.u} target="_blank" rel="noreferrer">{p.n}</a> : p.n}</td><td className="small">{p.s}</td></tr>)}</tbody>
        </table></div>
        <div className="tiny muted" style={{ marginTop: 6 }}>No se hace scraping de webs que no lo permiten ni se simulan actualizaciones. Cuando un dato no tiene fuente, la interfaz lo muestra como «pendiente de conexión» y el control de calidad lo penaliza.</div>
      </Card>
      {ds && (
        <div className="grid g2">
          <Card title="Fuentes consultadas en esta carga">
            <div className="stack" style={{ gap: 4 }}>{ds.sources.map((s, i) => <SourceLine key={i} s={s} />)}</div>
            <div className="small muted" style={{ marginTop: 8 }}>Instantánea generada: {fmtDateTime(ds.generatedAt)}</div>
          </Card>
          <Card title="Avisos de datos">
            {ds.warnings.length ? <ul className="clean small">{ds.warnings.map((w, i) => <li key={i} style={{ color: w.level === 'error' ? 'var(--bad)' : w.level === 'warn' ? 'var(--warn)' : undefined }}><b>{w.source}:</b> {w.message}</li>)}</ul> : <div className="muted small">Sin avisos.</div>}
          </Card>
        </div>
      )}
      {status && status.fetchLog.length > 0 && (
        <Card title="Registro de consultas a APIs (últimas 40)">
          <div className="tbl-wrap"><table>
            <thead><tr><th>Hora</th><th>Fuente</th><th>Estado</th><th>URL (claves ocultas)</th></tr></thead>
            <tbody>{status.fetchLog.map((l, i) => <tr key={i}><td className="mono small">{fmtDateTime(l.at)}</td><td>{l.source}</td><td>{l.ok ? <span className="badge b-alta">{l.cached ? 'caché' : `OK ${l.status ?? ''}`}</span> : <span className="badge b-sin" title={l.error}>Error {l.status ?? ''}</span>}</td><td className="mono tiny" style={{ wordBreak: 'break-all' }}>{l.url}</td></tr>)}</tbody>
          </table></div>
        </Card>
      )}
      <Card title="Modelos estadísticos utilizados">
        <div className="grid g2 small">
          <div className="stack" style={{ gap: 8 }}>
            <div><b>1. Valoración de equipos basada en xG.</b> Ataque y defensa de cada equipo = media ponderada (decaimiento 0,88 por partido) de sus últimos 10 partidos, combinando 70 % xG ajustado por regresión y 30 % goles reales, neutralizando el factor campo y ponderando por la calidad del rival (±15 % según su posición). Se contrae hacia la media de la liga con 4 partidos virtuales. Sin xG, usa solo goles.</div>
            <div><b>2. Regresión goles ~ xG.</b> Mínimos cuadrados sobre todos los partidos del dataset{reg ? <>: goles = <span className="mono">{reg.intercept.toFixed(3)} + {reg.slope.toFixed(3)}·xG</span> (R² {reg.r2.toFixed(2)}, n = {reg.n})</> : ''}. Convierte xG en goles esperados calibrados y detecta equipos que rinden por encima/debajo de su xG (regresión a la media).</div>
            <div><b>3. Poisson bivariante con corrección Dixon-Coles</b> (ρ = −0,05) para los marcadores 0-0, 1-0, 0-1 y 1-1. De la matriz de marcadores salen 1X2, doble oportunidad, Draw No Bet, hándicaps asiáticos, over/under y ambos marcan.</div>
            <div><b>4. Simulación Monte Carlo</b> (20.000 partidos) con incertidumbre en los parámetros: cada λ se muestrea de una Gamma cuyo coeficiente de variación crece cuando la muestra es pequeña. Aporta intervalos y contrasta el modelo analítico.</div>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            <div><b>5. Ajustes contextuales.</b> Localía (factor de liga), bajas y sanciones (impacto por jugador ponderado por estado: confirmado 100 %, muy probable 85 %, duda 50 %, no verificado 25 %), XI confirmado, descanso (≤ 3 días vs ≥ 5), carga (≥ 6 partidos en 21 días), fuerza relativa de liga en Europa (supuesto).</div>
            <div><b>6. Córneres, tarjetas y faltas:</b> binomial negativa (más varianza que Poisson). Tarjetas con factor árbitro contraído al 50 %. <b>Jugadores:</b> tasas por 90' contraídas hacia la media de su posición × minutos esperados si juega × factor del partido. Titularidad con los últimos partidos (×0,65 hacia atrás; log-loss 0,539 frente a 0,591 con la temporada entera, fuera de muestra). Goleador calibrado fuera de muestra (8,8 % previsto, 8,5 % real, n = 2.596). Con cuotas de jugador cargadas, el nivel se calibra con la media del mercado en titulares probables (escala logit) y solo cuenta como valor lo que se aparta de ese patrón; los tiros no se validan partido a partido (la fuente da totales de temporada).</div>
            <div><b>7. Mercado y valor.</b> Margen eliminado con el método de potencia. Probabilidad estimada = mezcla modelo/mercado (el modelo pesa 25-45 % con xG y 20-40 % sin xG: medido con datos reales, se desvía ~10 puntos del mercado de media en ambos casos). VE = p × cuota − 1. Umbral de valor: +2 %.</div>
            <div><b>8. Confianza</b> (alta/media/baja/sin recomendación): calidad de datos, muestra, consistencia, alineaciones, estabilidad del mercado, incertidumbre del partido, acuerdo modelo-mercado y fiabilidad del tipo de mercado, penalizada por cada fallo crítico del control de calidad.</div>
          </div>
        </div>
      </Card>
      <Card title="Limitaciones (léelas)">
        <ul className="clean small">
          <li>Las probabilidades son <b>estimaciones</b>, no certezas. Poisson asume independencia de goles y λ constante durante el partido; no captura bien expulsiones, goles tempranos ni cambios de guion.</li>
          <li>Diez partidos es una muestra pequeña: el ruido es grande, sobre todo en córneres, tarjetas y mercados de jugador.</li>
          <li>El ajuste por bajas usa impactos aproximados por jugador, no un modelo de alineación completo.</li>
          <li>La mezcla con el mercado reduce los falsos positivos, pero también hace que el modelo detecte menos valor: es deliberado.</li>
          <li>La actualización automática solo funciona <b>mientras el servidor esté encendido</b> (<code>npm.cmd run dev</code>). Con el ordenador apagado no se descargan alineaciones ni se registran predicciones. Las cuotas se renuevan poco por el límite de 500 créditos/mes: comprueba su antigüedad antes de apostar.</li>
          <li>La cuota de cierre automática es la última observada por la app antes del inicio, no necesariamente la de cierre real.</li>
          <li>Un buen historial requiere cientos de apuestas para distinguir habilidad de suerte. La confianza alta no garantiza el acierto.</li>
          <li><b>Juego responsable:</b> apuesta solo lo que puedas permitirte perder; mayores de 18. Si el juego deja de ser un entretenimiento, busca ayuda en <a href="https://www.jugarbien.es" target="_blank" rel="noreferrer">jugarbien.es</a>.</li>
        </ul>
      </Card>
    </div>
  );
}

const fmtMin = (m: number) => (m < 90 ? `${Math.round(m)} min` : m < 2880 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m / 1440)} d`);

// Información: qué es EquisDos, cómo funciona, lo básico de las apuestas y juego responsable.
import type { ReactNode } from 'react';
import { cloudEnabled } from './cloud';

const Q = ({ q, children, open }: { q: string; children: ReactNode; open?: boolean }) => (
  <details className="faq" open={open}>
    <summary>{q}</summary>
    <div className="faq-body">{children}</div>
  </details>
);
export const JuegoSeguro = () => <a href="https://www.juegoseguro.es" target="_blank" rel="noreferrer">juegoseguro.es</a>;

/** `portada`: se muestra debajo de la presentación (web de pago sin acceso), sin título propio. */
export function Info({ pickHour = 9, portada = false }: { pickHour?: number; portada?: boolean }) {
  return (
    <>
      {!portada && (
        <div className="page-head">
          <h1>Sobre EquisDos <span className="chip chip-mid beta">Beta</span></h1>
          <p className="sec-sub">Qué es esta web, cómo se hacen los pronósticos y lo básico para entenderlos, sin tecnicismos.</p>
        </div>
      )}

      <h2 className="lh">La web</h2>
      <Q q="¿Qué es EquisDos?" open>
        <p>Una web de pronósticos de fútbol <b>basados en estadística</b>. Cada día analizamos los partidos de las principales ligas y competiciones europeas, calculamos la probabilidad de cada resultado y elegimos las apuestas del día, explicando el porqué en lenguaje sencillo.</p>
        <p>No somos una casa de apuestas y aquí no se puede apostar: te damos la información y tú decides.</p>
      </Q>
      <Q q="¿La web está terminada?" open>
        <p>Todavía no: estamos en <b>fase beta</b>. Todo lo que ves funciona y se actualiza cada día, pero seguimos mejorando los cálculos y el diseño. Puede haber algún fallo, algún dato que tarde en llegar o cosas que cambien de sitio.</p>
      </Q>
      <Q q="¿De dónde salen los pronósticos?">
        <p>Recogemos resultados, estadísticas avanzadas (goles esperados, tiros, ocasiones), lesiones, sanciones, alineaciones y cuotas de varias casas. Un modelo estadístico estima la probabilidad de cada resultado y la mezclamos con la opinión del mercado.</p>
        <p>Los datos se actualizan solos cada 15 minutos. Las alineaciones oficiales se incorporan en cuanto se publican, normalmente una hora antes del partido.</p>
      </Q>
      <Q q="¿Cómo se eligen las apuestas del día?">
        <p>Cada día, a partir de las {pickHour}:00, se eligen solo entre partidos que aún no han empezado, y <b>no se cambian después</b>:</p>
        <ul>
          <li><b>La apuesta del día:</b> una simple con cuota entre 1,50 y 1,90, la más probable que encontramos.</li>
          <li><b>Las combinadas:</b> una para cada cuota objetivo (alrededor de 2, 5, 10, 20 y 40), buscando la combinación más probable. Cuanto más alta la cuota, más selecciones (de 2-3 en la de 2 hasta 10 en la de 40), cada una con cuota de 2,50 como mucho y al menos un 45 % de probabilidad. Sin empates, mezclando resultado, goles, ambos marcan y córneres, y sin repetir siempre las mismas selecciones.</li>
        </ul>
        <p>Cada apuesta lleva una etiqueta: <b>selección fuerte</b> (pasa todos los filtros), <b>razonable</b> (favoritos sensatos) o <b>confianza baja</b> (ese día no había nada mejor, la publicamos igualmente).</p>
      </Q>
      <Q q="¿De dónde salen las cuotas?">
        <p>La mayoría son de <b>Winamax</b>. Cuando no nos llega la cuota de una apuesta, la calculamos nosotros, así que <b>algunas son aproximadas</b>. La diferencia con la real no debería ser mucha.</p>
        <p>Las cuotas cambian a lo largo del día y cada casa pone las suyas: mira la de la tuya antes de apostar. Si es distinta, puedes apuntarla en «Mi seguimiento».</p>
      </Q>
      <Q q="¿Qué es el «Elo propio»?">
        <p>Una puntuación de la fuerza de cada club que calculamos nosotros con los resultados: ganar sube puntos y perder los baja, más cuanto más fuerte sea el rival y más amplia la diferencia de goles. Partimos de tres temporadas de resultados de 14 ligas europeas y lo actualizamos cada día con los resultados nuevos, también de ligas como la croata, la checa o la húngara.</p>
        <p>Sirve sobre todo para comparar equipos de ligas distintas en Champions y Europa League. En los partidos de liga pesa poco (un 25 %), porque ahí manda la forma reciente; en los europeos, la mitad. Si de un equipo no tenemos forma reciente, el partido se calcula solo con el Elo y se marca como menos fiable: esas selecciones solo entran en combinadas forzadas. El nivel de partida de cada liga es un supuesto (orientado por el ranking UEFA) que se va corrigiendo con los partidos europeos.</p>
      </Q>
      <Q q="¿Cómo llevo la cuenta de lo que yo he apostado?">
        <p>Cuando hagas una de nuestras apuestas, pulsa <b>«＋ La he apostado»</b> en su tarjeta y escribe cuánto has puesto y la cuota que te dio tu casa. En {portada ? <b>Mi seguimiento</b> : <a href="#/seguimiento">Mi seguimiento</a>} verás tu balance real, tus aciertos y lo que tienes en juego. Los resultados se ponen solos al acabar los partidos.</p>
        <p>Pulsa <b>Personalizar</b> para poner tu dinero inicial, cuánto apuestas en cada tipo y desde qué día cuenta. También puedes hacer que los tipos que sigues <b>se apunten solos</b> cuando entras en la web; si algún día no haces una, quítala.</p>
        {portada ? <p>Se guarda todo en tu cuenta: lo ves en el móvil y en el ordenador, y solo tú puedes verlo.</p>
          : cloudEnabled
            ? <p>Sin cuenta, se guardan <b>solo en tu navegador</b>. Si <a href="#/cuenta">creas una cuenta</a> (correo y contraseña), se guardan también en la nube: no se pierden y las ves en el móvil y en el ordenador. Solo tú puedes verlas.</p>
            : <p>Esos datos se guardan <b>solo en tu navegador</b>: no se envían a ningún sitio. Si cambias de móvil o borras los datos del navegador, se pierden, así que descarga una copia de vez en cuando (y la restauras en el otro dispositivo).</p>}
      </Q>

      <h2 className="lh">Lo básico de las apuestas</h2>
      <Q q="¿Qué es una cuota?">
        <p>Es lo que te pagan por cada euro apostado si aciertas. Con una cuota de <b>2,00</b>, si apuestas 10 € y aciertas cobras 20 € (10 € que pusiste + 10 € de ganancia). Si fallas, pierdes los 10 €.</p>
        <p>La cuota también dice qué probabilidad le da la casa: <b>1 ÷ cuota</b>. Una cuota de 2,00 equivale a un 50 %; una de 1,50, a un 67 %. Las casas siempre se guardan un margen, así que en la práctica pagan algo menos de lo justo.</p>
      </Q>
      <Q q="¿Qué significan nuestras probabilidades?">
        <p>Un 60 % significa que, en partidos parecidos, ese resultado se da unas <b>6 de cada 10 veces</b>.</p>
        <p>Que algo sea probable no lo hace seguro: un favorito al 70 % falla 3 de cada 10 veces. Por eso hay que mirar muchos días, no uno.</p>
      </Q>
      <Q q="Simples y combinadas: ¿cuál es la diferencia?">
        <p>Una <b>simple</b> es una sola selección. Una <b>combinada</b> junta varias en una apuesta: las cuotas se multiplican (pagan mucho más), pero <b>hay que acertarlas todas</b>.</p>
        <p>Ejemplo: tres favoritos con un 70 % cada uno. Por separado parecen fáciles, pero acertar los tres a la vez solo pasa un <b>34 %</b> de las veces (0,7 × 0,7 × 0,7). Las combinadas de cuota alta (20 o 40) se aciertan pocas veces: son para apostar muy poco.</p>
      </Q>
      <Q q="¿Qué es una «apuesta con valor»?">
        <p>Cuando creemos que algo ocurre más a menudo de lo que indica la cuota. Si la cuota es 2,50 (40 %) y nosotros estimamos un 48 %, a la larga esa apuesta tiene sentido, aunque se pueda fallar muchas veces seguidas.</p>
      </Q>
      <Q q="¿Cuánto debería apostar?">
        <ul>
          <li>Solo dinero que puedas permitirte perder sin que te afecte. Nunca el del alquiler, la comida o las facturas.</li>
          <li>Decide un presupuesto al mes y una cantidad fija por apuesta (por ejemplo, un 1-2 % del presupuesto) y no la cambies según la racha.</li>
          <li>Nunca intentes recuperar lo perdido apostando más: es la forma más rápida de perder más.</li>
          <li>En las combinadas de cuota alta, apuesta todavía menos que en las simples.</li>
        </ul>
      </Q>

      <h2 className="lh">Juego responsable</h2>
      <div className="card responsible">
        <p><b>Las apuestas son para mayores de 18 años</b> y deben ser un entretenimiento, no una forma de ganar dinero. A largo plazo, la mayoría de quienes apuestan pierden.</p>
        <p>Señales de alerta: apostar más de lo previsto, intentar recuperar pérdidas, mentir sobre lo que juegas, pedir dinero para apostar o sentir ansiedad si no juegas.</p>
        <p>Si te reconoces en alguna, para y pide ayuda. En <JuegoSeguro />, la web oficial de la Dirección General de Ordenación del Juego, encontrarás información y ayuda.</p>
      </div>

      <h2 className="lh">Aviso</h2>
      <div className="card">
        <p className="small">EquisDos es una web de información y estadística. No es una casa de apuestas y no acepta apuestas. Ningún pronóstico garantiza resultados: apostar implica riesgo de perder dinero.</p>
        <p className="small muted">Parte de los datos de fútbol: Football data provided by the Football-Data.org API.</p>
      </div>
    </>
  );
}

// Aprende: guía corta para quien empieza, cómo funciona la web y juego responsable.
import type { ReactNode } from 'react';
import { cloudEnabled } from './cloud';
import type { PublicData } from './data';

const Q = ({ q, children, open }: { q: string; children: ReactNode; open?: boolean }) => (
  <details className="faq" open={open}>
    <summary>{q}</summary>
    <div className="faq-body">{children}</div>
  </details>
);

export function Learn({ data }: { data: PublicData }) {
  return (
    <>
      <div className="page-head">
        <h1>Aprende</h1>
        <p className="sec-sub">Lo básico para entender las apuestas deportivas y nuestros pronósticos, sin tecnicismos.</p>
      </div>

      <h2 className="lh">Lo básico</h2>
      <Q q="¿Qué es una cuota?" open>
        <p>Es lo que te pagan por cada euro apostado si aciertas. Con una cuota de <b>2,00</b>, si apuestas 10 € y aciertas cobras 20 € (10 € que pusiste + 10 € de ganancia). Si fallas, pierdes los 10 €.</p>
        <p>La cuota también dice qué probabilidad le da la casa: <b>1 ÷ cuota</b>. Una cuota de 2,00 equivale a un 50 %; una de 1,50, a un 67 %. Las casas siempre se guardan un margen, así que en la práctica pagan algo menos de lo justo.</p>
      </Q>
      <Q q="¿Qué significan nuestras probabilidades?">
        <p>Para cada partido calculamos con estadística (goles, ocasiones, forma, bajas, alineaciones…) la probabilidad de cada resultado, y la contrastamos con lo que dicen las casas. Un 60 % significa que, en partidos parecidos, ese resultado se da unas <b>6 de cada 10 veces</b>.</p>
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

      <h2 className="lh">Cómo funciona esta web</h2>
      <Q q="¿De dónde salen los pronósticos?">
        <p>Recogemos resultados, estadísticas avanzadas (goles esperados, tiros, ocasiones), lesiones, sanciones, alineaciones y cuotas de varias casas de las principales ligas y competiciones europeas. Un modelo estadístico estima la probabilidad de cada resultado y la mezclamos con la opinión del mercado.</p>
        <p>Los datos se actualizan solos cada 15 minutos. Las alineaciones oficiales se incorporan en cuanto se publican, normalmente una hora antes del partido.</p>
      </Q>
      <Q q="¿Cómo se eligen las apuestas del día?">
        <p>Cada día, a partir de las {data.pickHour}:00, se eligen solo entre partidos que aún no han empezado, y <b>no se cambian después</b>:</p>
        <ul>
          <li><b>La apuesta del día:</b> una simple con cuota entre 1,50 y 1,90, la más probable que encontramos.</li>
          <li><b>Las combinadas:</b> una para cada cuota objetivo (≈2, 5, 10, 20 y 40), buscando la combinación más probable. Cuanto más alta la cuota, más selecciones (de 2-3 en la de ≈2 hasta 10 en la de ≈40), cada una con cuota de 2,50 como mucho y al menos un 45 % de probabilidad. Sin empates, mezclando resultado, goles, ambos marcan y córneres, y sin repetir siempre las mismas selecciones.</li>
          <li><b>El balance de la web</b> solo cuenta la simple ({data.stakes.simple} €) y las combinadas ≈2 y ≈5 ({data.stakes.combo} € cada una). Las de ≈10, ≈20 y ≈40 se publican y se cierran igual, pero quedan fuera del balance: son apuestas de mucho riesgo.</li>
        </ul>
        <p>Cada apuesta lleva una etiqueta: <b>selección fuerte</b> (pasa todos los filtros), <b>razonable</b> (favoritos sensatos) o <b>confianza baja</b> (ese día no había nada mejor, la publicamos igualmente para que el seguimiento sea completo).</p>
      </Q>
      <Q q="¿Qué es el «Elo propio»?">
        <p>Una puntuación de la fuerza de cada club que calculamos nosotros con los resultados: ganar sube puntos y perder los baja, más cuanto más fuerte sea el rival y más amplia la diferencia de goles. Partimos de tres temporadas de resultados de 14 ligas europeas y lo actualizamos cada día con los resultados nuevos, también de ligas como la croata, la checa o la húngara.</p>
        <p>Sirve sobre todo para comparar equipos de ligas distintas en Champions y Europa League. En los partidos de liga pesa poco (un 25 %), porque ahí manda la forma reciente; en los europeos, la mitad. Si de un equipo no tenemos forma reciente, el partido se calcula solo con el Elo y se marca como menos fiable: esas selecciones solo entran en combinadas forzadas. El nivel de partida de cada liga es un supuesto (orientado por el ranking UEFA) que se va corrigiendo con los partidos europeos.</p>
      </Q>
      <Q q="¿Qué significa una cuota con «≈»?">
        <p>Que es <b>aproximada</b>. De Winamax solo recibimos las cuotas de resultado (1X2). Para ambos marcan, más/menos goles, goles de un equipo y córneres calculamos la cuota con nuestra probabilidad y el margen habitual de la casa en ese mercado.</p>
        <p>La cuota real puede ser algo distinta: <b>compruébala siempre en tu casa antes de apostar</b>. En «Mis apuestas» puedes apuntar la cuota que te hayan dado de verdad. En el seguimiento de la web, las apuestas con cuotas aproximadas tienen también un balance aproximado.</p>
      </Q>
      <Q q="¿Por qué enseñáis también las que falláis?">
        <p>Porque es la única forma honesta de saber si los pronósticos sirven. En <a href="#/resultados">Resultados</a> están todas las apuestas publicadas, con su resultado y el balance con dinero ficticio. No borramos nada.</p>
      </Q>
      <Q q="¿Cómo llevo la cuenta de lo que yo he apostado?">
        <p>Cuando hagas una de nuestras apuestas, pulsa <b>«＋ La he apostado»</b> en su tarjeta y escribe cuánto has puesto y la cuota que te dio tu casa. En <a href="#/resultados/mias">Resultados → Mis apuestas</a> verás tu balance real, tus aciertos y lo que tienes en juego. Los resultados se ponen solos al acabar los partidos.</p>
        {cloudEnabled
          ? <p>Sin cuenta, se guardan <b>solo en tu navegador</b>. Si <a href="#/cuenta">creas una cuenta gratis</a> (correo y contraseña), se guardan también en la nube: no se pierden y las ves en el móvil y en el ordenador. Solo tú puedes verlas.</p>
          : <p>Esos datos se guardan <b>solo en tu navegador</b>: no se envían a ningún sitio. Si cambias de móvil o borras los datos del navegador, se pierden, así que descarga una copia de vez en cuando (y la restauras en el otro dispositivo).</p>}
      </Q>

      <h2 className="lh">Juego responsable</h2>
      <div className="card responsible">
        <p><b>Las apuestas son para mayores de 18 años</b> y deben ser un entretenimiento, no una forma de ganar dinero. A largo plazo, la mayoría de quienes apuestan pierden.</p>
        <p>Señales de alerta: apostar más de lo previsto, intentar recuperar pérdidas, mentir sobre lo que juegas, pedir dinero para apostar o sentir ansiedad si no juegas.</p>
        <p>Si te reconoces en alguna, para y pide ayuda. En <a href="https://www.jugarbien.es" target="_blank" rel="noreferrer">jugarbien.es</a> encontrarás información, test de autoevaluación y cómo inscribirte en el registro de autoprohibición para no poder jugar en las casas autorizadas en España.</p>
      </div>

      <h2 className="lh">Aviso</h2>
      <div className="card">
        <p className="small">Football Intel es un proyecto de información y estadística. No es una casa de apuestas, no acepta apuestas, no tiene acuerdos comerciales con ninguna casa ni cobra por sus pronósticos. Las cuotas mostradas son orientativas y pueden no coincidir con las actuales. Ningún pronóstico garantiza resultados: apostar implica riesgo de perder dinero.</p>
      </div>
    </>
  );
}

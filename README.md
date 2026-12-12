# EquisDos

Plataforma de análisis futbolístico y detección de oportunidades estadísticas para Premier League, LaLiga, Bundesliga, Serie A, Ligue 1, Champions League y Europa League.

React + TypeScript (Vite) en el frontend, Express en el backend. Las claves de API **solo** viven en el servidor (`.env`); el navegador nunca las ve.

> ⚠️ Herramienta de análisis. Las probabilidades son estimaciones, no certezas. Juega con responsabilidad (+18) — [juegoseguro.es](https://www.juegoseguro.es).

## Arranque

```powershell
npm.cmd install
npm.cmd run dev
```

(En PowerShell usa `npm.cmd`: Windows bloquea por defecto el script `npm.ps1`.)

- Frontend: http://localhost:5173 · API: http://localhost:8787 (Vite redirige `/api` al servidor).
- Sin claves, la app arranca en **modo demo** con datos **ficticios** claramente marcados (equipos, jugadores, lesiones, árbitros y cuotas inventados).
- Producción: `npm run build` y luego `npm start` (Express sirve `dist/`).
- Pruebas: `npm.cmd test` (modelos, cruce de nombres entre proveedores y dos actualizaciones en vivo simuladas, sin llamadas reales).

## Modo en vivo: APIs y claves

Copia `.env.example` a `.env` y rellena lo que tengas. Reinicia `npm run dev`.

| Variable | Proveedor | Para qué | Plan gratuito |
|---|---|---|---|
| `FOOTBALL_DATA_KEY` (**obligatoria**) | [football-data.org](https://www.football-data.org/client/register) | Calendario, resultados (forma), clasificaciones, árbitro | 10 req/min. PL, PD, BL1, SA, FL1, CL. **EL no incluida** |
| `BSD_API_KEY` | [BSD](https://sports.bzzoiro.com) | Bajas de los próximos 4 días (5 grandes ligas y Europa), alineaciones probables y confirmadas, árbitro, resultados de todas las ligas y tiros, córneres y xG de Champions, Europa League y las jornadas que el CSV aún no trae | 7.500 consultas/día. No dice de dónde saca los datos: en la Premier manda el Fantasy oficial, su xG estimado no se usa y sus alineaciones probables son solo informativas. Comprobado el 12/12/2026 contra nuestras fuentes (`server/providers/bsd.ts`) |
| `API_FOOTBALL_KEY` | [API-Football](https://dashboard.api-football.com/register) | **Ya no hace falta (12/12/2026): BSD cubre lo mismo y la cuenta está suspendida.** Lesiones/sanciones, XI confirmados (~1 h antes), contraste de calendario | 100 req/día. **Gratis: solo ayer/hoy/mañana y sin estadísticas de la temporada actual** (jugadores pendientes) |
| (sin clave) | [football-data.co.uk](https://www.football-data.co.uk) | xG, tiros, a puerta, córneres, faltas y tarjetas por partido (5 ligas); árbitros y designaciones (Inglaterra) | CSV gratuitos, ~2 actualizaciones/semana |
| (sin clave) | [Fantasy Premier League](https://fantasy.premierleague.com) | Jugadores de la Premier con xG/xA, bajas oficiales y registro partido a partido (minutos, titularidad, goles, asistencias, amarillas) | API pública |
| (sin clave) | [premierleague.com](https://www.premierleague.com/stats) | Tiros (bloqueados incluidos), tiros a puerta y faltas de cada jugador de la Premier en la temporada | API que usa la propia web (no documentada; si falla, última copia guardada) |
| (clave pública de la web) | [laliga.com](https://www.laliga.com/estadisticas-avanzadas) | Jugadores de LaLiga: minutos, titularidades, goles, asistencias, tiros, tiros a puerta, faltas, tarjetas | API que usa la propia web (no documentada; si falla, última copia guardada) |
| (sin clave) | [legaseriea.it](https://www.legaseriea.it/serie-a/statistiche/giocatori) | Jugadores de la Serie A: lo mismo que LaLiga + xG | API que usa la propia web (no documentada; si falla, última copia guardada) |
| `ODDS_API_KEY` | [The Odds API](https://the-odds-api.com/) | Cuotas 1X2 de Winamax y otras casas (NBA: también totales y hándicaps) | 500 créditos/mes (fútbol 1 por competición y descarga; NBA 3, máx. 1 vez al día) |

## Actualización

El servidor guarda la última instantánea (`server/data/snapshot.json`) y la sirve al abrir la app sin gastar peticiones. Hay tres formas de actualizar:

- **Automática** (interruptor «Auto», activada por defecto). Funciona **mientras el servidor esté encendido**, aunque cierres la pestaña. Cada minuto decide qué hace falta:
  - **Alineaciones:** cada 5 min para partidos que empiezan en < 75 min, hasta tener los dos XI. Entonces recalcula y registra la fase «alineaciones».
  - **Partidos, resultados y lesiones:** cada 30 min (lesiones con caché de 3 h).
  - **Cuotas:** solo competiciones con partidos en < 36 h, primero las que juegan antes, como mucho cada 6 h (cada 2 h si un partido empieza en < 3 h), nada de madrugada (salvo partido en < 3 h) y solo si quedan créditos para el resto del mes (reserva = 40 + 10 × días que faltan).
  - **bet365 y bwin (gratis):**
    - football-data.co.uk (`fixtures.csv`, se publica ~2 veces por semana): 1X2 de bet365 y bwin, y de bet365 más/menos 2,5 y hándicap asiático, en las 5 grandes ligas, Países Bajos, Portugal y Turquía.
    - API-Football: todos los mercados de bet365/bwin de los partidos de las próximas 12 h, como mucho 6 partidos nuevos por actualización y solo si quedan ≥ 60 peticiones del día.
    - Son cuotas de comparación: la probabilidad justa sale de la casa de referencia si la hay; si no, de la de menor margen entre bet365, bwin y Winamax.
- **«Actualizar»**: fuerza todas las fuentes, reutilizando lo muy reciente (cuotas < 15 min, lesiones < 30 min, partidos < 5 min). Tarda unos segundos (hasta ~1 min si hay que pedir mucho a football-data, por su límite de 10/min).
- **Por partido**: «Revisión previa» (lesiones, horario y cuotas de su competición) y «Revisar alineaciones» (desde 3 h antes del inicio).

Tras cada actualización se comparan los datos con los anteriores. Se detectan cuotas que se mueven ≥ 5 %, bajas nuevas o que cambian de estado, XI confirmados (con quién estaba en duda y juega o no), cambios de horario, resultados y value bets que aparecen o desaparecen. Todo eso sale en un aviso, en «Cambios recientes» del Dashboard y en cada partido. La pestaña «Fuentes y modelos» muestra las cuotas de uso que quedan, la antigüedad de las cuotas y una bitácora de cada actualización.

Los nombres de equipos se cruzan entre proveedores exigiendo coincidencia de local, visitante y fecha, uno a uno (nunca «Real Sociedad» con «Real Madrid»). Lo que no se puede emparejar con seguridad no se usa y se avisa.

### Qué NO está conectado (y se muestra como «pendiente de conexión»)

- **xG/xGA en competiciones europeas y posesión**: el xG de las 5 grandes ligas (y Portugal, Países Bajos y Turquía) sale de football-data.co.uk, que lo publica desde 2026/27; en la Premier, el Fantasy cubre los partidos que aún no estén. El de Champions y Europa League sale de BSD (solo el medido, no el estimado); los partidos sin xG cuentan con sus goles. Si a un equipo le falta xG en más del 40 % de sus últimos 10 partidos, se usan solo goles y la confianza máxima es **media**.
  Comprobado el 12/12/2026 con 797 partidos de 10 ligas de esta temporada: con 70 % xG el error (log-loss 1X2) baja de 0,998 a 0,982 frente a usar solo goles.
- **Cuotas de córneres y tarjetas**: la app calcula sus probabilidades, pero no su valor esperado. Tampoco las de **jugadores**: Winamax no las publica en The Odds API (ver abajo); puedes escribir tu cuota de Winamax en el detalle de cada selección.
- **Jugadores de Bundesliga, Ligue 1 y competiciones europeas** y **árbitros fuera de Inglaterra**: sin fuente oficial completa (bundesliga.com no da tiros a puerta, minutos ni titularidades; ligue1.com no da titularidades; uefa.com tiene muy pocos partidos por jugador). Understat y similares se descartaron.

### Página automática en GitHub (sin el ordenador encendido)

GitHub Actions (`.github/workflows/actualizar.yml`) hace cada 15 minutos lo mismo que el programador del servidor, con `npm run once` (`server/runOnce.ts`): datos, cuotas con el presupuesto de créditos, alineaciones, cartera diaria a partir de las 9:00 (hora de Madrid) y liquidación. Después publica la página de solo lectura en GitHub Pages.

- **Claves:** van en los secretos cifrados del repositorio (Settings → Secrets and variables → Actions): `FOOTBALL_DATA_KEY`, `API_FOOTBALL_KEY`, `ODDS_API_KEY`, `ODDSPAPI_KEY`, `BSD_API_KEY` y `CLIENTES_KEY` (`BALLDONTLIE_KEY` solo hace falta si se activa la NBA). Nunca se escriben en archivos ni en la página. El script de publicación aborta si encuentra alguna. Los nombres de la caché ya no llevan la clave dentro.
- **Datos:**
  - En el repositorio, con un commit cada vez que cambian: histórico, cartera diaria, créditos y cuotas de cierre (ver `.gitignore`).
  - En la caché de GitHub Actions: la caché de respuestas de las APIs (`server/.cache`, se borra lo que tenga más de 14 días) y los datos regenerables (instantánea, NBA, bitácoras).
- **Página:** se regenera solo cuando hay datos nuevos y carga siempre los archivos frescos.
- **Dirección pública:** https://equisdos.web.app (Firebase Hosting, gratis). Firebase solo guarda la página; los datos los lee de GitHub, así que se actualizan solos. Cuando cambia el código, y después de que GitHub publique la suya, se sube con `npm run publicar:web` (hace falta haber entrado una vez con `npx firebase-tools login`).
- **En el ordenador:** `Abrir Football Intel.bat` baja antes los datos de GitHub (los de la nube mandan) y arranca el servidor con `CARTERA_DIARIA=off`, para que la cartera la elija solo GitHub. Los cambios locales en `server/data` se descartan al arrancar.
- **Si GitHub deja de ejecutarlo:** en repositorios públicos los flujos programados se desactivan tras 60 días sin actividad. Se reactiva en la pestaña Actions → «Actualizar y publicar» → Enable workflow.
- **Puntualidad:** GitHub puede retrasar las ejecuciones programadas unos minutos.

### Seguimiento: cartera diaria ficticia

La pestaña Seguimiento lleva una cartera con dinero ficticio. Cada día se eligen **1 apuesta simple de 20 €** y **1 combinada de 5 € por cada cuota objetivo** (≈2, 5, 10, 20 y 40).

- **Cuándo se eligen:** en la primera actualización a partir de las 9:00, solo con partidos que aún no han empezado. Una vez elegidas no se cambian (registro en `server/data/dailyLog.json`).
- **La simple:** cuota 1,50–1,90 y la más segura posible. Tiene que ser de una liga principal, con lesiones comprobadas y la cuota no descolgada. El mercado la ve favorita (≥ 50 %), la estimación final le da ≥ 48 % y el modelo no la contradice (≥ 42 %). Entre las que cumplen, se elige la de mayor probabilidad estimada. Si ninguna cumple, ese día no hay simple.
- **Las combinadas:** las del modo «Mayor probabilidad» de la pestaña Combinadas, incluida la de respaldo «con sentido». Si no se puede formar una sin forzar, ese hueco queda vacío y se muestra el motivo.
- **Mercados:** solo los que se liquidan solos con el marcador (sin mercados de jugador).
- **Liquidación:** automática. Cada pata guarda su resultado y el marcador, también en combinadas ya perdidas, para ver qué falló. Una pata nula cuenta como cuota 1.
- **La cuenta:** por día (apostado, beneficio y saldo acumulado), por tipo de apuesta y total. Las estadísticas de todas las value bets (calibración, CLV…) siguen debajo, en «Validación del modelo».
- El seguimiento se puso a cero el 5/12/2026 y otra vez el 6/12/2026, al cambiar las apuestas a 20 € la simple y 5 € cada combinada. Las copias del histórico anterior están en el ordenador, en `server/data/history-copia-*.json`.

### Ligas secundarias (solo para completar combinadas)

- **Qué entra:** solo los partidos de unos pocos equipos: Noruega (Viking y Bodø/Glimt), Portugal (Benfica, Porto, Sporting CP, SC Braga), Países Bajos (Ajax, PSV, Feyenoord, AZ) y Turquía (Galatasaray, Fenerbahçe, Beşiktaş, Trabzonspor). La lista está en `src/types.ts` (`secondary.focus`, con el nombre del CSV).
- **Datos (gratis, sin claves nuevas):** football-data.co.uk da los resultados de la temporada de toda la liga (los rivales también se valoran) y, salvo Noruega, tiros, córneres, tarjetas y **xG** por partido; con ellos se calculan la clasificación y la forma. El calendario sale de la lista de eventos de The Odds API (no gasta créditos) y el resultado final de API-Football o del CSV, para liquidar el histórico.
- **Cuotas:** solo 1X2 (lo único que publica Winamax): **1 crédito por liga** y actualización, igual que las ligas principales.
- **Uso:** nunca salen como value bet. En Combinadas solo completan la cuota: cada pata secundaria penaliza la combinada (×0,85 en la probabilidad), siempre hay al menos una pata de liga principal y se marcan como «relleno». Sin lesiones ni alineaciones de esos equipos (la combinada lo avisa).

### Mercados de jugador de fútbol (Premier League, LaLiga y Serie A)

- **Datos Premier:** FPL partido a partido + premierleague.com (tiros y tiros a puerta de la temporada). Se actualizan con cada actualización; los partidos nuevos entran solos.
- **Datos LaLiga y Serie A:** webs oficiales laliga.com y legaseriea.it (datos Opta: minutos, titularidades, goles, asistencias, tiros con bloqueados, tiros a puerta, faltas, tarjetas; xG solo en la Serie A). Son las API que usan esas webs (laliga.com con la clave pública de su propia web, sustituible con `LALIGA_WEB_KEY` en `.env`); si fallan, última copia guardada con aviso.
- **Registro partido a partido (LaLiga y Serie A):** estas webs solo dan totales de temporada. En cada actualización se guardan los totales (`server/data/league_logs.json`); cuando la web suma un partido a un equipo, la diferencia son los datos de cada jugador en ese partido, **tiros incluidos**. Empieza a llenarse desde la puesta en marcha; si el servidor está apagado mientras un equipo juega dos partidos, esos dos no entran (se avisa).
- **Titularidad:** últimos partidos del equipo con más peso a lo reciente (×0,65 por partido hacia atrás) × probabilidad oficial de jugar (solo Premier). Medido fuera de muestra en la Premier 2026-27: log-loss 0,539 frente a 0,591 con la proporción de toda la temporada. En LaLiga y Serie A, los partidos anteriores al registro cuentan con la proporción de titularidades de la temporada, así que al principio la estimación es la de toda la temporada (menos precisa) y mejora jornada a jornada; las bajas salen de API-Football (solo ayer/hoy/mañana).
- **Probabilidades:** goleador, 1+/2+ tiros a puerta, 1+/2+/3+ tiros y asistencia (vista «Tiros y goles»); tarjeta del jugador y 1+/2+ faltas cometidas (vista «Tarjetas y faltas»). Tarjeta: amarillas/90 × factor del árbitro si hay historial; faltas: tasa propia del jugador, sin ajuste por rival. Tasa por 90' de la temporada contraída hacia la media de su posición × minutos esperados **si juega** (estas apuestas se suelen anular si no participa) × fuerza del partido. El modelo de goleador está bien calibrado fuera de muestra (8,8 % previsto frente a 8,5 % real en 2.596 actuaciones); los tiros no se pueden validar partido a partido porque la fuente solo da totales de temporada.
- **Con el XI confirmado** (API-Football lo publica 20-40 min antes; la app lo consulta sola desde 75 min antes, o a mano): la tabla se queda solo con los titulares (titularidad 100 %), el selector marca esos partidos con «● XI» y aparecen los destacados (2 titulares más probables en 2+ tiros, 1+ a puerta, goleador, tarjeta y 2+ faltas). Bajo cada probabilidad va la **cuota mínima** de Winamax a partir de la cual tendría valor (1,03 ÷ probabilidad). El histórico liquida solo goleador, asistencia, tarjeta y tiros (las faltas no están en el registro por partido).
- **Cuotas:** Winamax no publica cuotas de jugadores en The Odds API, así que la tabla muestra solo probabilidades (pulsa una celda y escribe la cuota de Winamax para ver su valor). La descarga bajo demanda de otras casas (1xBet, 3 créditos por partido) solo se ofrece si no hay cuotas de Winamax.
- **Valor:** son mercados de una sola cara (solo «más de»), así que el margen no se puede quitar con precisión. Por eso el nivel del modelo se calibra con la media del mercado en los titulares probables (desplazamiento en escala logit por tipo de apuesta, mínimo 12 jugadores) y solo cuenta como valor lo que se aparta de ese patrón. Las casas tasan a los suplentes casi como titulares: un jugador con titularidad < 70 % nunca se recomienda. Entran en Value bets (filtro «Jugadores») y en Combinadas (una selección por partido, como mucho 2 de jugador).
- **Perfiles tácticos**: requieren datos de eventos. La pestaña táctica lo indica en vez de inventar.
- **Alineaciones probables** (solo confirmadas, ~1 h antes).

Siguiente paso natural: un plan de API-Football con `fixtures/statistics` (tiros, córneres, tarjetas, xG por partido) para activar esos mercados.

## Secciones: Fútbol y NBA

> **NBA desactivada de momento** (`NBA_ENABLED = false` en `src/features.ts`): no se muestra, no se descarga y no gasta créditos de cuotas. Para recuperarla, poner `true`. La demo ficticia también se ha quitado: la app usa siempre datos reales.

Arriba del menú lateral hay dos secciones grandes:

- **Fútbol:** todo lo anterior, más la **Copa del Rey**. Su calendario y sus cuotas salen de The Odds API, porque football-data.org no la incluye gratis. Los equipos de categorías inferiores no tienen datos, así que en esos partidos no se calcula modelo y se muestran las probabilidades del mercado sin margen.
- **NBA:** usa `BALLDONTLIE_KEY` (gratis, 5 peticiones/min). De balldontlie salen los equipos y los partidos de la temporada; la app guarda los partidos y en cada actualización solo pide los últimos días. Las cuotas (ganador, hándicap y total) vienen de The Odds API.
  - **Modelo:** ataque y defensa por equipo con los resultados (más peso a lo reciente) y ventaja de campo estimada con los datos. Juega en noches seguidas: −1,5 pts. Margen y total siguen una normal, con su desviación medida en los residuos.
  - **Probabilidad estimada:** 30 % modelo y 70 % mercado sin margen, corrigiendo el sesgo de cada tipo de mercado.
  - **Jugadores (nba.com, sin clave):** en cada actualización (cada 30 min) se descarga de `stats.nba.com` el registro jugador-partido de toda la temporada en una sola petición. Es la API que usa la propia web nba.com/stats: no está documentada, y si falla se usa la última copia guardada con aviso. Los partidos nuevos entran solos.
    - Previsión de puntos, rebotes, asistencias y triples: minutos esperados (últimos 20 partidos, más peso a lo reciente) × producción por minuto de la temporada × ajuste por rival (no se aplica en triples, porque no mejoraba).
    - Distribución binomial negativa con dispersión y calibración medidas **fuera de muestra**: cada partido se predice solo con los anteriores. Las métricas están en «Fuentes, modelo y limitaciones».
    - Un jugador que no jugó el último partido de su equipo se marca como «¿baja?» y nunca se recomienda.
  - **Cuotas de jugadores (bajo demanda):** no se descargan solas. En Jugadores → «Cargar cuotas de este partido» cuestan 4 créditos de The Odds API por partido (puntos, rebotes, asistencias y triples), y la app nunca baja de 20 créditos. Para cada línea se usa la casa de menor margen; la probabilidad estimada es 35 % modelo y 65 % mercado sin margen, y hay valor si el VE supera el +3 %. Entran en Value bets (filtro «Jugadores») y en Combinadas, con una selección por partido para no combinar apuestas correlacionadas.
  - **Pestañas:** Partidos, Jugadores, Clasificación (calculada con los resultados), Value bets y Combinadas (mismo día, cuota objetivo).
  - **Límites:** no hay parte oficial de lesiones, así que la confianza máxima es «media». Confirma siempre que el jugador juega.

## Cuentas de usuario en la web pública (Firebase, gratis)

La web pública permite crear una cuenta con correo y contraseña para guardar «Mis apuestas» en la nube.
Sin configurar, la web funciona igual pero sin cuentas (las apuestas apuntadas se quedan en el navegador).

1. En https://console.firebase.google.com crea un proyecto (plan gratuito Spark, sin tarjeta). Analytics no hace falta.
2. **Authentication → Comenzar → Correo electrónico/contraseña → Habilitar.** En *Configuración → Dominios autorizados*,
   añade `samueelp1.github.io`.
3. **Firestore Database → Crear base de datos** (modo producción, ubicación europea, p. ej. `eur3`).
   En **Reglas**, pega el contenido de `firestore.rules` y pulsa **Publicar**.
4. **Configuración del proyecto → Tus apps → Web (</>)**: registra la app y copia el objeto `firebaseConfig`.
5. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**, nombre `FIREBASE_WEB_CONFIG`,
   valor: el objeto `firebaseConfig` tal cual.

Esa configuración **no es secreta** (Firebase la diseña para ir dentro de la página); lo que protege los datos son las
reglas de `firestore.rules`: cada usuario solo puede leer y escribir su propio documento. Firebase se descarga del CDN
de Google solo cuando alguien abre «Mi cuenta» o ya había entrado.

## Seguimiento: cada usuario el suyo, y el de la web solo para el administrador

- **Mi seguimiento** (`src/public/Tracking.tsx`, `mine.ts`): cada visitante apunta lo que hace él. Puede poner su dinero inicial, importes por tipo, desde qué día cuenta y qué tipos se apuntan solos (solo los que no habían empezado al activarlo). Se guarda en el navegador y, con cuenta, en su documento de Firestore (`apuestas` y `ajustes`). Si en Firebase siguen las reglas antiguas, las apuestas se guardan igual y los ajustes se quedan en el dispositivo.
- **Administrador** (`#/admin`, `AdminPage.tsx`, `admin.ts`): solo con la cuenta del administrador. Ventana de Clientes (`Zona.tsx`, `Chat.tsx`, `clientes.ts`: chat y accesos), seguimiento completo de la web (`admin.json` cifrado con su clave pública, ver `admin.ts`) y avisos al móvil con ntfy (`scripts/avisar.mjs`). Quién puede qué: `firestore.rules`. Con el secreto `CLIENTES_KEY` la web es de pago: `public.json` y el histórico se publican cifrados.
- `public.json` no lleva importes ni balance, y la web pública ya no incluye `history.json`. Sí lleva el resultado de las apuestas de los últimos 90 días: hace falta para cerrar las que ha apuntado cada usuario.
- **Límite:** este repositorio es público y guarda `server/data/history.json` sin cifrar, porque el robot lo necesita entre ejecuciones.

## Copia privada para el móvil (solo lectura)

`npm.cmd run publish:static` genera en `publish/` una copia de solo lectura con los datos de la última actualización del servidor: la app entera en una página, más `snapshot.json`, `changes.json`, `history.json` y `status.json`. El script aborta si encuentra cualquier clave del `.env` en los archivos. Esa carpeta se publica como Artifact privado de claude.ai (solo visible con tu cuenta). La copia no se conecta a las APIs: para refrescarla, vuelve a generarla y publícala en el mismo enlace.

## Estructura

```
server/            Express: proxy de APIs, caché, histórico inmutable (server/data/history.json)
  state.ts         Ejecuta actualizaciones, detecta cambios (diff.ts), registra y liquida el histórico
  scheduler.ts     Actualización automática con presupuesto de cuotas
  providers/       football-data.org, API-Football, The Odds API
  snapshot.ts      Normaliza todo al modelo de datos común (src/types.ts) sin inventar nada
src/lib/           Modelos: stats, model (Poisson/Dixon-Coles/Monte Carlo/mercados), odds, evaluate
                   (confianza + control de calidad), combos, tactics, tracking
src/data/demo.ts   Generador de datos FICTICIOS
src/tabs/          Las 10 pestañas
```

## Modelos (resumen)

1. **Valoración de equipos**: últimos 10 partidos con decaimiento, 70 % xG ajustado por regresión + 30 % goles, neutralizando campo y ponderando la calidad del rival; contracción hacia la media de liga.
2. **Regresión goles ~ xG** (MCO) sobre todo el dataset.
3. **Poisson bivariante + Dixon-Coles** → 1X2, doble oportunidad, DNB, hándicaps, over/under 0.5–4.5, ambos marcan, goles por equipo y por parte.
4. **Monte Carlo** (20.000 simulaciones) con incertidumbre de parámetros (λ ~ Gamma).
5. **Ajustes**: bajas ponderadas por estado, XI confirmado, descanso, carga, fuerza de liga en Europa.
6. **Córneres/tarjetas/faltas**: binomial negativa. **Jugadores**: tasas por 90' contraídas × minutos esperados si juega × factor del partido; calibradas con el mercado cuando hay cuotas.
7. **Valor**: margen eliminado con el método de potencia; probabilidad estimada = mezcla modelo/mercado (el modelo pesa un 5-10 %: en 4.533 partidos de 2023-2026, cuando se separaba del mercado acertaba el mercado); VE = p × cuota − 1; umbral +2 %.
8. **Confianza** y **control de calidad de 10 puntos** (los fallos críticos rebajan o descartan).
9. **Corrección de sesgo sistemático**: en cada tipo de selección (con xG y sin xG por separado, mínimo 8 partidos) se mide la desviación media del modelo frente al mercado sin margen y se resta, para que solo cuente como valor lo específico de cada partido.
12. **Enfrentamientos directos**: cada partido muestra los últimos 5 enfrentamientos (football-data.org, todas las competiciones y temporadas), con el balance del local, goles por partido, ambos marcan y más de 2.5. Se piden al abrir el partido y se guardan 24 h. Es contexto: el modelo no lo usa.
11. **Cuotas: Winamax**. El valor esperado, las value bets, las combinadas y la cuota de cierre usan el precio de Winamax: el de su web española (OddsPapi) y, si no está, el de la francesa (OddsPapi o The Odds API), que suele ser más bajo. La probabilidad justa del mercado sigue saliendo de la casa con menor margen. **En The Odds API, Winamax solo publica el 1X2**: los demás mercados (más/menos, hándicaps, jugadores) no tienen cuota en la app; en el detalle de cada selección puedes escribir la cuota que veas en Winamax para saber si tiene valor. Por eso ya no se descargan cuotas de jugadores (Winamax no las publica). En el modo demo se usa la casa de referencia.
10. **Combinadas**: todas las selecciones del mismo día (selector de día). Si ninguna combinación cumple las reglas estrictas de valor, la app propone igualmente una combinada **«con sentido»** (etiqueta propia; nunca en el modo «valor»): solo favoritos claros donde el mercado sin margen y el modelo dan ≥ 45 %, cuota 1,10–3,00, cuota de Winamax no más de un 8 % por encima de la justa (si no, huele a error de cuota), sin bajas críticas sin revisar y VE ≥ −15 % por selección. Solo se queda sin combinada un día sin al menos 2 partidos con cuotas. Cada selección ofrece hasta 2 alternativas que cumplen las mismas reglas y mantienen la cuota cerca del objetivo; los totales se recalculan al elegir.

## Histórico

- Append-only: las predicciones no se editan ni se borran; solo se liquidan **una vez** (el servidor responde 409 si se intenta de nuevo).
- En vivo se registran automáticamente las value bets (recomendadas y descartadas) por fase (inicial / previa / alineaciones) y se liquidan solas las de goles y resultado al conocerse el marcador. Las de jugador se liquidan con el registro partido a partido (nula si el jugador no jugó): goleador en Premier, LaLiga y Serie A; tiros y tiros a puerta en LaLiga y Serie A. Las de tiros de la Premier se liquidan a mano.
- Las entradas ficticias de demo se guardan aparte y sí pueden borrarse.

## Limitaciones

La actualización automática solo funciona con el servidor encendido: con el ordenador apagado no se capturan alineaciones ni se registran predicciones. Las cuotas se renuevan poco por el límite de créditos; comprueba su antigüedad antes de apostar. La cuota de cierre automática es la última observada por la app antes del inicio. Diez partidos son una muestra pequeña; córneres, tarjetas y mercados de jugador son especialmente ruidosos.

## Elo propio

`server/elo.ts` + `src/lib/elo.ts`. Se recalcula en cada actualización (≈ 0,3 s con la caché):

- **Historia:** 3 temporadas de los CSV de football-data.co.uk de 14 ligas (las 5 grandes, Portugal, Países Bajos, Bélgica, Turquía, Grecia, Escocia, Austria, Polonia y Noruega).
- **Día a día:** la consulta por fecha de API-Football (ayer y hoy) trae todas las ligas; se guardan en `server/data/eloStore.json` los resultados de Champions, Europa y Conference League y de las primeras divisiones donde juegan sus equipos (Croacia, Chequia, Hungría…). El plan gratuito solo da ayer/hoy/mañana: lo que no se guarda a tiempo se pierde.
- **Parámetros:** K 20 (liga) / 30 (Europa), ventaja de campo 65, multiplicador por diferencia de goles, regresión del 10 % a la media de la liga al empezar temporada. Nivel de partida de cada liga: supuesto (`LEAGUE_BASE`). Goles por punto Elo: calibrado con las dos últimas temporadas (≈ 180 puntos = 1 gol).
- **Uso en el modelo:** con forma de los dos equipos, el Elo pesa un 25 % en liga y un 50 % en cruces europeos. Sin forma de alguno, modelo solo Elo si los dos lo tienen asentado (≥ 10 partidos), con una laguna de datos en todas sus selecciones (solo entran en combinadas forzadas).

## OddsPapi (cuotas de Winamax de goles, ambos marcan y córneres)

`server/providers/oddsPapi.ts`, secreto `ODDSPAPI_KEY`. Plan gratuito: 250 consultas al mes.

- Cada descarga son 2 consultas (5 grandes ligas; Champions y Europa League), de `winamax.es` (si un grupo no trae cuotas, de `winamax.fr`, y la española se vuelve a probar a los 7 días). Se reparten las consultas que quedan entre las horas que quedan de mes (nunca más de una cada 4 h) y hay una descarga extra entre las 8 y las 9 para la cartera del día. El contador lo da `/v4/account`, que no gasta.
- Mercados que se usan: 1X2, doble oportunidad, empate no válido, hándicap (medios goles), goles totales y por equipo, ambos marcan, resultado/doble oportunidad/goles de la 1.ª parte, «gana alguna parte», equipo que marca en la 1.ª parte, tiros totales y goleadores (estos, fuera de la cartera diaria). La lista completa de lo que llega está en `server/data/winamaxMercados.json`.
- Comprobado con las temporadas 2023-2026 de las 5 grandes ligas (5.255 partidos; tiros y córneres, 4.101): en los mercados por partes y de hándicap, lo previsto se desvía 3 puntos o menos de lo ocurrido; los tiros totales mejoran la media de la liga y las medias de córneres por equipo se acercan a la de la liga porque apenas predicen.
- Los códigos de mercado se traducen con el catálogo oficial `/v4/markets` (1 consulta, guardado 30 días): 1X2, ambos marcan, goles (todas las líneas), goles por equipo, doble oportunidad, empate no válido, córneres totales y por equipo. Solo partido completo. El hándicap asiático no se usa (el catálogo no aclara el signo).
- Solo rellena lo que The Odds API no da de Winamax; con estas cuotas esas selecciones dejan de ser «≈».

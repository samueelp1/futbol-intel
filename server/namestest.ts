// Prueba del cruce de nombres entre proveedores (football-data.org ↔ The Odds API / API-Football). npm test
import { matchFixtures, teamSimilarity } from './util';

const cases: [string, string, boolean][] = [
  ['Real Sociedad de Fútbol', 'Real Sociedad', true], ['Real Sociedad de Fútbol', 'Real Madrid', false], ['Real Madrid CF', 'Real Madrid', true],
  ['Club Atlético de Madrid', 'Atlético Madrid', true], ['Club Atlético de Madrid', 'Real Madrid', false], ['Athletic Club', 'Athletic Bilbao', true],
  ['Manchester City FC', 'Manchester City', true], ['Manchester City FC', 'Manchester United', false], ['Manchester United FC', 'Man Utd', true],
  ['FC Internazionale Milano', 'Inter Milan', true], ['FC Internazionale Milano', 'AC Milan', false], ['AC Milan', 'AC Milan', true], ['FC Internazionale Milano', 'Inter', true],
  ['FC Bayern München', 'Bayern Munich', true], ['Borussia Dortmund', 'Borussia Monchengladbach', false], ['Borussia Mönchengladbach', 'Borussia Monchengladbach', true],
  ['Bayer 04 Leverkusen', 'Bayer Leverkusen', true], ['Paris Saint-Germain FC', 'Paris Saint Germain', true], ['Olympique de Marseille', 'Marseille', true],
  ['Tottenham Hotspur FC', 'Tottenham Hotspur', true], ['Wolverhampton Wanderers FC', 'Wolverhampton Wanderers', true], ['Wolverhampton Wanderers FC', 'Wolves', true],
  ['Brighton & Hove Albion FC', 'Brighton and Hove Albion', true], ['Nottingham Forest FC', 'Nottingham Forest', true], ['Real Betis Balompié', 'Real Betis', true],
  ['RC Celta de Vigo', 'Celta Vigo', true], ['Deportivo Alavés', 'Alavés', true], ['Sevilla FC', 'Sevilla', true], ['Villarreal CF', 'Villarreal', true],
  ['Newcastle United FC', 'Newcastle United', true], ['West Ham United FC', 'West Ham United', true], ['Leeds United FC', 'Leeds United', true], ['Leeds United FC', 'Newcastle United', false],
  ['SSC Napoli', 'Napoli', true], ['AS Roma', 'AS Roma', true], ['SS Lazio', 'Lazio', true], ['Juventus FC', 'Juventus', true], ['Atalanta BC', 'Atalanta BC', true],
  ['1. FC Köln', 'FC Koln', true], ['1. FSV Mainz 05', 'FSV Mainz 05', true], ['RB Leipzig', 'RB Leipzig', true], ['Eintracht Frankfurt', 'Eintracht Frankfurt', true],
  ['Hull City AFC', 'Hull City', true], ['Ipswich Town FC', 'Ipswich Town', true], ['Coventry City FC', 'Coventry City', true], ['Real Racing Club de Santander', 'Racing Santander', true],
  ['Real Racing Club de Santander', 'Real Sociedad', false], ['Sporting Clube de Portugal', 'Sporting Lisbon', true], ['Celta Vigo', 'Real Madrid', false],
  ['Rayo Vallecano de Madrid', 'Real Madrid', false], ['Rayo Vallecano de Madrid', 'Rayo Vallecano', true], ['RCD Espanyol de Barcelona', 'Barcelona', false],
  ['RCD Espanyol de Barcelona', 'Espanyol', true], ['FC Barcelona', 'Barcelona', true], ['Stade Rennais FC 1901', 'Rennes', true], ['Olympique Lyonnais', 'Lyon', true],
  ['Stade Brestois 29', 'Brest', true], ['ES Troyes AC', 'Troyes', true], ['Paris FC', 'Paris Saint Germain', false], ['Hellas Verona FC', 'Hellas Verona', true],
  ['US Lecce', 'Lecce', true], ['ACF Fiorentina', 'Fiorentina', true], ['Torino FC', 'Juventus', false], ['FC St. Pauli 1910', 'St. Pauli', true],
  ['TSG 1899 Hoffenheim', 'Hoffenheim', true], ['RCD Espanyol de Barcelona', 'Espanol', true], ['Club Atlético de Madrid', 'Ath Madrid', true],
  ['Athletic Club', 'Ath Bilbao', true], ['Hamburger SV', 'Hamburg', true], ['AC Milan', 'Milan', true], ['FC Internazionale Milano', 'Milan', false],
  ['Nottingham Forest FC', "Nott'm Forest", true], ['Borussia Mönchengladbach', "M'gladbach", true], ['Everton FC', 'Liverpool', false], ['Nottingham Forest FC', 'Notts County', false],
];
let bad = 0;
for (const [a, b, want] of cases) {
  const v = teamSimilarity(a, b);
  if (v >= 0.7 !== want) { bad++; console.error('✗', a, '|', b, v.toFixed(2), 'esperado', want ? 'coincide' : 'distinto'); }
}
// Emparejamiento uno a uno con local/visitante y fecha: el caso que falló con datos reales
const at = '2026-12-02T19:00:00Z';
const fx = [{ h: 'Real Sociedad de Fútbol', a: 'Real Madrid CF', at }, { h: 'FC Barcelona', a: 'Club Atlético de Madrid', at }];
const ev = [{ h: 'Barcelona', a: 'Atlético Madrid', at }, { h: 'Real Sociedad', a: 'Real Madrid', at }];
const m = matchFixtures(ev, fx, (e) => ({ home: e.h, away: e.a, at: e.at }), (f) => ({ home: f.h, away: f.a, at: f.at }));
const okPairs = m.get(ev[0]) === fx[1] && m.get(ev[1]) === fx[0];
if (!okPairs) { bad++; console.error('✗ emparejamiento de partidos incorrecto'); }
console.log(bad ? `${bad} fallos en el cruce de nombres` : `Cruce de nombres OK (${cases.length} casos + emparejamiento)`);
if (bad) process.exit(1);

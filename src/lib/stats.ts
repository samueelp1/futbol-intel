// Utilidades estadísticas puras (sin dependencias): distribuciones, RNG con semilla, regresión.

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let logP = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

/** P(X <= k) para Poisson. */
export function poissonCdf(k: number, lambda: number): number {
  let s = 0;
  for (let i = 0; i <= Math.floor(k); i++) s += poissonPmf(i, lambda);
  return Math.min(1, s);
}

function logGamma(z: number): number {
  // Aproximación de Lanczos
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Binomial negativa parametrizada por media y "size" r (sobredispersión: var = mu + mu²/r). */
export function negBinPmf(k: number, mu: number, r: number): number {
  if (mu <= 0) return k === 0 ? 1 : 0;
  const p = r / (r + mu);
  return Math.exp(logGamma(k + r) - logGamma(r) - logGamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p));
}

export function negBinCdf(k: number, mu: number, r: number): number {
  let s = 0;
  for (let i = 0; i <= Math.floor(k); i++) s += negBinPmf(i, mu, r);
  return Math.min(1, s);
}

/** P(X > line) para una línea .5 */
export function overProb(line: number, mu: number, dist: 'poisson' | 'negbin' = 'poisson', r = 15): number {
  const k = Math.floor(line);
  return 1 - (dist === 'poisson' ? poissonCdf(k, mu) : negBinCdf(k, mu, r));
}

export function samplePoisson(lambda: number, rnd: () => number): number {
  // Knuth (válido para lambdas pequeñas como las del fútbol)
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

/** Muestra de Gamma(shape, scale) — Marsaglia & Tsang. */
export function sampleGamma(shape: number, scale: number, rnd: () => number): number {
  if (shape < 1) return sampleGamma(shape + 1, scale, rnd) * Math.pow(rnd(), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      // Box-Muller
      const u1 = rnd() || 1e-12;
      const u2 = rnd();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
}

export interface Regression {
  slope: number;
  intercept: number;
  r2: number;
  n: number;
}

/** Mínimos cuadrados ordinarios y = a + b x */
export function linearRegression(xs: number[], ys: number[]): Regression {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return { slope: 1, intercept: 0, r2: 0, n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = sxx === 0 || syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2, n };
}

export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Media ponderada con decaimiento exponencial (índice 0 = más reciente). */
export function decayedMean(xs: number[], decay = 0.88): number {
  let w = 1;
  let s = 0;
  let ws = 0;
  for (const x of xs) {
    s += x * w;
    ws += w;
    w *= decay;
  }
  return ws ? s / ws : 0;
}

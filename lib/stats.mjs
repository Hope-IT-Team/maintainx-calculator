// MaintainX Data: ordinary least squares with one explanatory variable, and what is needed to say how far to
// trust it (confidence interval, p-value, R-squared, Durbin-Watson, prediction interval). Added 2026-12-07.
// No libraries. test/run-tests.mjs checks it against textbook values.

function lgamma(x) {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x; let tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of g) ser += c / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
// continued fraction for the incomplete beta function (Numerical Recipes, Lentz)
function betacf(a, b, x) {
  const tiny = 1e-30; const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap; if (Math.abs(d) < tiny) d = tiny; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny; c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny; d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny; c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny; d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}
function ibeta(x, a, b) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (front * betacf(a, b, x)) / a : 1 - (front * betacf(b, a, 1 - x)) / b;
}
export const tPValue = (t, df) => ibeta(df / (df + t * t), df / 2, 0.5); // two-sided
export function tCritical(df, alpha = 0.05) {
  let lo = 0, hi = 1000;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (tPValue(mid, df) > alpha) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

export function linreg(x, y) {
  const n = x.length;
  if (n < 3 || y.length !== n) return null;
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const mx = mean(x), my = mean(y);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  if (!sxx) return null; // x never changes: there is nothing to fit
  const slope = sxy / sxx, intercept = my - slope * mx;
  const resid = y.map((v, i) => v - (intercept + slope * x[i]));
  const sse = resid.reduce((s, e) => s + e * e, 0);
  const df = n - 2, s = Math.sqrt(sse / df), se = s / Math.sqrt(sxx);
  const crit = tCritical(df);
  const p = se > 0 ? tPValue(slope / se, df) : (slope ? 0 : 1);
  const dw = sse > 0 ? resid.slice(1).reduce((acc, e, i) => acc + (e - resid[i]) ** 2, 0) / sse : null;
  return {
    n, slope, intercept, p, r2: syy ? 1 - sse / syy : null, ciLow: slope - crit * se, ciHigh: slope + crit * se, durbinWatson: dw,
    predict(x0) { const fit = intercept + slope * x0; const half = crit * s * Math.sqrt(1 + 1 / n + (x0 - mx) ** 2 / sxx); return { fit, low: fit - half, high: fit + half }; },
  };
}

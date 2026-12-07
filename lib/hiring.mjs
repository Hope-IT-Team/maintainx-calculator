// The hiring signal and forecast: the history-based maintenance staffing model drafted for Hope, which needs no
// labor hours. Five indicators, weights 30/25/20/15/10, each scored 0 / 50 / 100; "hire" when the index holds at
// 70 or more for three months; staff needed = monthly orders divided by what one person has sustainably handled.
// The cut-offs are proposals, not validated rules.
//
//  - "Sustainable" is learned from this team's own good months, so the model can say demand has outrun the team.
//    It cannot say the team is larger than it needs to be.
//  - The same headcount is assumed for every past month (MaintainX gives no staffing history).
import { normalise, pacificMonth } from './kpi.mjs';
import { classify } from './insights.mjs';
import { linreg } from './stats.mjs';

const DAY = 864e5;
export const MODEL = {
  weights: { completion: 0.30, backlog: 0.25, time: 0.20, workload: 0.15, growth: 0.10 },
  labels: { completion: 'Completed vs submitted', backlog: 'Backlog growth in the month', time: 'Time to complete vs good months', workload: 'Orders per person vs sustainable', growth: 'Volume, last 3 months vs 3 before' },
  trigger: 70, triggerMonths: 3,
  bands: [[25, 'Maintain current staffing'], [50, 'Monitor staffing levels'], [70, 'Conduct a staffing assessment'], [85, 'Recommend hiring if sustained'], [101, 'Priority staffing assessment']],
};
export const SCORE = {
  completion: (r) => (r == null ? null : r >= 1 ? 0 : r >= 0.9 ? 50 : 100),
  backlog: (g) => (g == null ? null : g <= 0 ? 0 : g <= 0.10 ? 50 : 100),
  time: (x) => (x == null ? null : x <= 1.10 ? 0 : x <= 1.30 ? 50 : 100),
  workload: (x) => (x == null ? null : x <= 1.00 ? 0 : x <= 1.15 ? 50 : 100),
  growth: (g) => (g == null ? null : g < 0.05 ? 0 : g <= 0.15 ? 50 : 100),
};
export function hiringIndex(scores) {
  let sum = 0, weight = 0;
  for (const [k, w] of Object.entries(MODEL.weights)) if (scores[k] != null) { sum += scores[k] * w; weight += w; }
  return weight ? Math.round((sum / weight) * 10) / 10 : null;
}
export const band = (v) => (v == null ? null : MODEL.bands.find(([max]) => v < max)[1]);

// Relative effort by kind of work (not hours).
export function complexity(trade) {
  const t = String(trade || '').toLowerCase();
  if (/major/.test(t)) return 3;
  if (/hvac|heating|cooling/.test(t)) return 2.5;
  if (/plumb|electric/.test(t)) return 2;
  if (/door|lock|hardware|applian|paint|drywall|cosmetic/.test(t)) return 1.5;
  return 1;
}

const median = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const round = (x, p = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** p) / 10 ** p);

// months: [{ month, submitted, completed, backlogEnd, medianDays }] oldest first
export function scoreMonths(months, { fte, perFte, baselineDays }) {
  return months.map((m, i) => {
    const prev = months[i - 1];
    const sum = (from, to) => months.slice(from, to).reduce((s, x) => s + x.submitted, 0);
    const values = {
      completion: m.submitted ? m.completed / m.submitted : null,
      backlog: prev ? (m.backlogEnd - prev.backlogEnd) / Math.max(1, prev.backlogEnd) : null,
      time: baselineDays > 0 && m.medianDays != null ? m.medianDays / baselineDays : null,
      workload: perFte > 0 && fte > 0 ? m.submitted / fte / perFte : null,
      growth: i >= 5 && sum(i - 5, i - 2) ? sum(i - 2, i + 1) / sum(i - 5, i - 2) - 1 : null,
    };
    const scores = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, SCORE[k](v)]));
    return { ...m, values, scores, index: hiringIndex(scores) };
  });
}

export function prepare(rawOrders) {
  const byId = new Map();
  for (const raw of rawOrders) { const n = normalise(raw); if (n && n.id != null) byId.set(n.id, n); }
  const list = [...byId.values()];
  for (const w of list) w.c = classify(w);
  return list;
}

// the full Pacific months inside the window: after the month it starts in, before the current one
export function fullMonths(start, now) {
  const first = pacificMonth(start), current = pacificMonth(now), names = [];
  for (let [y, m] = first.split('-').map(Number); ;) { m++; if (m > 12) { m = 1; y++; } const k = `${y}-${String(m).padStart(2, '0')}`; if (k >= current) break; names.push(k); }
  return names;
}

export function hiring(rawOrders, opts) {
  const now = new Date(opts.now || Date.now()).getTime();
  const start = now - (opts.windowDays || 365) * DAY;
  const all = prepare(rawOrders);
  const departments = [...new Set(all.map((w) => w.c.dept))].sort();
  const dept = opts.dept && (opts.dept === 'All' || departments.includes(opts.dept)) ? opts.dept : departments.includes('Maintenance') ? 'Maintenance' : 'All';
  const weighted = !!opts.weighted;
  const units = (w) => (weighted ? complexity(w.c.trade) : 1);
  const fte = opts.fte > 0 ? opts.fte : 1;
  const mine = all.filter((w) => (dept === 'All' || w.c.dept === dept) && w.status !== 'CANCELED' && w.status !== 'SKIPPED');

  const first = pacificMonth(start), current = pacificMonth(now);
  const names = fullMonths(start, now);
  const cm = mine.map((w) => ({ w, c: pacificMonth(w.created), d: w.status === 'DONE' && w.completed != null ? pacificMonth(w.completed) : null, u: units(w) }));
  const history = names.map((month) => {
    let submitted = 0, completed = 0, backlogEnd = 0; const days = [];
    for (const { w, c, d, u } of cm) {
      if (c === month) submitted += u;
      if (d === month) { completed += u; days.push(Math.max(0, (w.completed - w.created) / DAY)); }
      if (c <= month && !(w.status === 'DONE' && (d == null || d <= month))) backlogEnd += u;
    }
    return { month, submitted: round(submitted), completed: round(completed), backlogEnd: round(backlogEnd), medianDays: round(median(days), 2) };
  });
  const base = { dept, departments, weighted, fte, excludedNoCategory: dept === 'All' ? 0 : all.filter((w) => w.c.dept === 'No category' && w.created >= start).length };
  if (history.filter((h) => h.submitted > 0).length < 4) return { ...base, available: false, reason: 'The hiring signal needs at least four full months of orders. Pull 180 or 365 days.' };

  const good = history.filter((h) => h.submitted && h.completed / h.submitted >= 0.95);
  const learned = good.length >= 3 ? good : history.filter((h) => h.submitted);
  const autoPerFte = round(median(learned.map((h) => h.completed / fte)));
  const perFte = opts.perFte > 0 ? opts.perFte : autoPerFte;
  const baselineDays = round(median(learned.map((h) => h.medianDays)), 2);
  const scored = scoreMonths(history, { fte, perFte, baselineDays });
  const latest = scored[scored.length - 1];
  const trigger = opts.trigger >= 40 && opts.trigger <= 100 ? opts.trigger : MODEL.trigger;
  const triggerMonths = opts.triggerMonths >= 1 && opts.triggerMonths <= 6 ? Math.round(opts.triggerMonths) : MODEL.triggerMonths;
  let streak = 0;
  for (let i = scored.length - 1; i >= 0 && scored[i].index != null && scored[i].index >= trigger; i--) streak++;

  const openNow = mine.filter((w) => w.status === 'OPEN' || w.status === 'IN_PROGRESS').reduce((s, w) => s + units(w), 0);
  const excess = Math.max(0, openNow - median(history.map((h) => h.backlogEnd)));
  const clearMonths = opts.clearMonths > 0 ? opts.clearMonths : 6;
  const demand = mean(history.slice(-3).map((h) => h.submitted));
  const required = perFte > 0 ? (demand + excess / clearMonths) / perFte : null;
  const need = (x) => (x == null ? null : Math.max(0, Math.ceil(x - 1e-9) - fte));

  const fit = linreg(history.map((_, i) => i), history.map((h) => h.submitted));
  const avg = mean(history.map((h) => h.submitted));
  const autoGrowth = fit && fit.p < 0.05 && avg ? round((fit.slope * 12 * 100) / avg, 0) : 0;
  const growthPct = Number.isFinite(opts.growthPct) ? opts.growthPct : autoGrowth;

  const bySite = new Map();
  for (const { w, c, u } of cm) if (c > first && c < current) bySite.set(w.site, (bySite.get(w.site) || 0) + u);
  const sizes = [...bySite.values()].map((v) => v / Math.max(1, history.length)).sort((a, b) => a - b);
  const q = (p) => (sizes.length ? sizes[Math.min(sizes.length - 1, Math.floor(p * sizes.length))] : 0);
  const siteSizes = { small: round(q(0.25)), typical: round(q(0.5)), large: round(q(0.85)) };
  const newSites = opts.newSites > 0 ? opts.newSites : 0;
  const siteSize = siteSizes[opts.siteSize] != null ? opts.siteSize : 'typical';
  const horizon = [3, 6, 12].includes(opts.months) ? opts.months : 6;
  const forecast = Array.from({ length: horizon }, (_, i) => {
    const k = i + 1;
    // catch-up on the extra backlog runs for the same months here as in "staff needed now"
    const d = Math.max(0, demand * (1 + (growthPct / 100) * (k / 12))) + newSites * siteSizes[siteSize] + (k <= clearMonths ? excess / clearMonths : 0);
    const need_ = perFte > 0 ? d / perFte : null;
    return { monthsAhead: k, demand: round(d, 0), staffNeeded: round(need_, 1), hires: need(need_) };
  });

  return {
    ...base, available: true,
    perFte, autoPerFte, perFteSource: opts.perFte > 0 ? 'set by you' : good.length >= 3 ? `median of ${good.length} months with 95%+ completion` : 'median of all months (too few good months)',
    baselineDays, latestMonth: latest.month, index: latest.index, band: band(latest.index), streak,
    trigger, triggerMonths, triggered: streak >= triggerMonths,
    indicators: Object.keys(MODEL.weights).map((k) => ({ key: k, name: MODEL.labels[k], weight: MODEL.weights[k], value: latest.values[k], score: latest.scores[k] })),
    history: scored.map((h) => ({ month: h.month, submitted: h.submitted, completed: h.completed, backlogEnd: h.backlogEnd, medianDays: h.medianDays, index: h.index })),
    demand: round(demand, 0), openNow: round(openNow, 0), excessBacklog: round(excess, 0), clearMonths, required: round(required, 1), hiresNow: need(required),
    growthPct, autoGrowth, newSites, siteSize, siteSizes, horizon, forecast,
    firstShortMonth: (forecast.find((f) => f.hires > 0) || {}).monthsAhead || null,
  };
}

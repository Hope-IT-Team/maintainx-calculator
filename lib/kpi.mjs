// The figures engine. Pure functions: no network, no storage.
//  - Months, weeks and "today" are Pacific time; MaintainX timestamps are UTC.
//  - MaintainX keeps no status history, so time-in-status and reopen rate cannot be computed from a pull.
//  - Labor hours are labelled by source: logged, estimated, category average. If one estimate value covers 90%
//    or more of estimates it is treated as a default and ignored, and staffing-by-hours is withheld.

import { glance, checks, regression, classify } from './insights.mjs';

export const TZ = 'America/Los_Angeles';
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const pacificYMD = (d) => ymdFmt.format(new Date(d));
export const pacificMonth = (d) => pacificYMD(d).slice(0, 7);

const DAY = 864e5;
const OPEN_ACTIONABLE = new Set(['OPEN', 'IN_PROGRESS']);
const HELD = new Set(['ON_HOLD']);
const PAID_HOURS_PER_MONTH = 2080 / 12; // 173.33

export const SETTINGS = {
  // Demo starting points. Scored 0..100 by straight-line between "fine" and "bad".
  weights: { capacity: 0.40, backlog: 0.25, risk: 0.25, trend: 0.10 },
  thresholds: {
    utilization: { fine: 0.80, bad: 1.10 },
    completionRatio: { fine: 1.00, bad: 0.80 },
    backlogWeeks: { fine: 1, bad: 4 },
    agedShare: { fine: 0.10, bad: 0.40 }, // actionable open orders older than 30 days
    overdueShare: { fine: 0.05, bad: 0.25 },
    highStaleShare: { fine: 0.0, bad: 0.30 }, // HIGH priority open longer than 3 days
    pmOnTime: { fine: 0.95, bad: 0.70 },
    demandGrowth: { fine: 0.05, bad: 0.20 },
  },
  bands: [
    [25, 'Current staffing looks adequate'],
    [50, 'Monitor staffing levels'],
    [70, 'Conduct a staffing assessment'],
    [85, 'Recommend additional staffing if this is sustained'],
    [101, 'Priority staffing assessment'],
  ],
  productiveSensitivity: [0.50, 0.60, 0.65, 0.75],
  backlogClearMonths: 3,
  highStaleDays: 3,
  agedDays: 30,
};

// ---------- small helpers ----------
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const ms = (s) => { if (!s) return null; const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const round = (x, p = 1) => (x == null ? null : Math.round(x * 10 ** p) / 10 ** p);
export function median(a) {
  const v = a.filter((x) => x != null).sort((x, y) => x - y);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
export function percentile(a, p) {
  const v = a.filter((x) => x != null).sort((x, y) => x - y);
  if (!v.length) return null;
  const i = Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1));
  return v[i];
}
const sum = (a) => a.reduce((s, x) => s + x, 0);
// 0 at "fine", 100 at "bad", straight line between, works whichever way round fine/bad are.
export function score(x, { fine, bad }) {
  if (x == null) return null;
  const t = (x - fine) / (bad - fine);
  return Math.round(Math.max(0, Math.min(1, t)) * 100);
}
function monthsBetween(startMonth, endMonth) {
  const out = []; let [y, m] = startMonth.split('-').map(Number); const [ey, em] = endMonth.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
const prevMonth = (mo) => { let [y, m] = mo.split('-').map(Number); m--; if (!m) { m = 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; };

// ---------- normalise one MaintainX work order ----------
// Time entries can appear in `times`, `timeItems` or `expenditures` (the spec does not say which is
// authoritative). Take TIME entries from the FIRST array that has any, never summed across arrays, so
// nothing is counted twice. Same for parts and expenses.
export function normalise(w) {
  const created = ms(w.createdAt);
  if (created == null || w.deletedAt) return null;
  const arrays = [w.times, w.timeItems, w.expenditures].filter(Array.isArray);
  const timeSrc = arrays.find((a) => a.some((e) => e && e.type === 'TIME'));
  const otherSrc = [w.expenditures, w.times, w.timeItems].filter(Array.isArray).find((a) => a.some((e) => e && e.type && e.type !== 'TIME'));
  const timeEntries = timeSrc ? timeSrc.filter((e) => e && e.type === 'TIME') : [];
  const others = otherSrc ? otherSrc.filter((e) => e && e.type && e.type !== 'TIME') : [];
  const loggedSec = sum(timeEntries.map((e) => num(e.durationTotal) ?? (num(e.quantity) != null ? e.quantity * 3600 : 0)));
  const est = num(w.estimatedTime);
  const cats = Array.isArray(w.categories) ? w.categories.filter((c) => typeof c === 'string') : [];
  return {
    id: w.id, seq: w.sequentialId ?? w.id,
    status: String(w.status || '').toUpperCase(),
    priority: String(w.priority || 'NONE').toUpperCase(),
    type: String(w.type || 'OTHER').toUpperCase(),
    created, completed: ms(w.completedAt), due: ms(w.dueDate), dueFull: !!w.dueDateIsFullDay,
    cats, cat: cats[0] || 'Uncategorized',
    site: (w.location && w.location.name) || 'No location',
    hasCat: cats.length > 0, hasLoc: !!(w.location && w.location.name) || w.locationId != null,
    loggedH: loggedSec > 0 ? loggedSec / 3600 : 0,
    maxEntryH: Math.max(0, ...timeEntries.map((e) => (num(e.durationTotal) || 0) / 3600)),
    hasTime: timeEntries.length > 0,
    estH: est && est > 0 ? est / 3600 : null, hadEst: !!(est && est > 0),
    laborCost: sum(timeEntries.map((e) => num(e.rowTotal) || 0)) / 100,
    partsCost: sum(others.filter((e) => e.type === 'PART').map((e) => num(e.rowTotal) || 0)) / 100,
    expenseCost: sum(others.filter((e) => e.type === 'EXPENSE').map((e) => num(e.rowTotal) || 0)) / 100,
  };
}

// ---------- the report ----------
export function analyze(rawOrders, opts) {
  const now = (opts.now instanceof Date ? opts.now : new Date(opts.now || Date.now())).getTime();
  const windowDays = opts.windowDays || 180;
  const start = now - windowDays * DAY;
  const fte = opts.fte > 0 ? opts.fte : 10;
  const productive = opts.productivePct > 0 ? opts.productivePct : 0.65;
  const targetUtil = opts.targetUtil > 0 ? opts.targetUtil : 0.85;
  const S = SETTINGS;

  // de-duplicate by id (the two pulls overlap), drop deleted and undated orders
  const byId = new Map(); let skipped = 0;
  for (const raw of rawOrders) { const n = normalise(raw); if (!n || n.id == null) { skipped++; continue; } byId.set(n.id, n); }
  const all = [...byId.values()];

  // Seen in the first live pull (2026-12-07): no logged time, and nearly every order carried the same
  // estimate, so "labor hours" were only a count of orders and the staffing figures meant nothing. If one
  // value covers 90% or more of the estimates (20 or more of them), it is a default, not an estimate.
  const estCounts = new Map(); let estTotal = 0;
  for (const w of all) if (w.estH) { estCounts.set(w.estH, (estCounts.get(w.estH) || 0) + 1); estTotal++; }
  let placeholder = null;
  if (estTotal >= 20) { const [v, n] = [...estCounts.entries()].sort((a, b) => b[1] - a[1])[0]; if (n / estTotal >= 0.9) placeholder = { hours: v, share: n / estTotal }; }
  if (placeholder) for (const w of all) if (w.estH === placeholder.hours) { w.estH = null; w.defaultEst = true; }
  for (const w of all) w.c = classify(w);

  // category median logged hours, from finished orders that have logged time (all pulled data)
  const catSamples = new Map(); const allSamples = [];
  for (const w of all) if (w.status === 'DONE' && w.loggedH > 0) { allSamples.push(w.loggedH); (catSamples.get(w.cat) || catSamples.set(w.cat, []).get(w.cat)).push(w.loggedH); }
  const globalMedian = allSamples.length >= 5 ? median(allSamples) : null;
  const catMedian = (c) => { const s = catSamples.get(c); return s && s.length >= 3 ? median(s) : globalMedian; };
  const hours = (w) => {
    if (w.loggedH > 0) return { h: w.loggedH, src: 'logged' };
    if (w.estH) return { h: w.estH, src: 'estimated' };
    const m = catMedian(w.cat); if (m) return { h: m, src: 'category average' };
    return { h: null, src: 'unknown' };
  };
  for (const w of all) Object.assign(w, { hrs: hours(w) });

  const created = all.filter((w) => w.created >= start && w.created <= now);
  const doneInWin = all.filter((w) => w.status === 'DONE' && w.completed != null && w.completed >= start && w.completed <= now);
  const openActionable = all.filter((w) => OPEN_ACTIONABLE.has(w.status));
  const onHold = all.filter((w) => HELD.has(w.status));
  const openAll = openActionable.concat(onHold);
  const ageDays = (w) => (now - w.created) / DAY;
  const cycleDays = (w) => (w.completed - w.created) / DAY;

  // ---- labor sourcing ----
  const srcCount = { logged: 0, estimated: 0, 'category average': 0, unknown: 0 };
  for (const w of created) srcCount[w.hrs.src]++;
  const nCreated = created.length;
  const share = (k) => (nCreated ? srcCount[k] / nCreated : 0);
  const loggedShare = share('logged'), loggedEstShare = share('logged') + share('estimated');
  const knownShare = nCreated ? 1 - share('unknown') : 0;
  const grade = loggedShare >= 0.6 ? 'A' : loggedEstShare >= 0.5 ? 'B' : 'C';
  const hoursUsable = knownShare >= 0.3;

  // ---- monthly trend ----
  const curMonth = pacificMonth(now);
  const months = monthsBetween(pacificMonth(start), curMonth);
  const rows = months.map((mo) => {
    const c = created.filter((w) => pacificMonth(w.created) === mo);
    const d = doneInWin.filter((w) => pacificMonth(w.completed) === mo);
    const known = c.filter((w) => w.hrs.h != null);
    return {
      month: mo, partial: mo === curMonth || mo === pacificMonth(start),
      created: c.length, completed: d.length,
      completionRatio: c.length ? round(d.length / c.length, 3) : null,
      demandHours: round(sum(known.map((w) => w.hrs.h)), 1), hoursCoverage: c.length ? round(known.length / c.length, 2) : null,
    };
  });
  const lastFull = prevMonth(curMonth);
  const full = rows.filter((r) => !r.partial);
  const latest = rows.find((r) => r.month === lastFull && !r.partial) || null;

  // ---- capacity ----
  const capHours = fte * PAID_HOURS_PER_MONTH * productive;
  const util = latest && hoursUsable && latest.demandHours != null ? latest.demandHours / capHours : null;

  // ---- backlog ----
  const backlogKnown = openActionable.filter((w) => w.hrs.h != null);
  const backlogHours = sum(backlogKnown.map((w) => w.hrs.h));
  const weeklyCap = capHours / 4.333;
  const backlogWeeks = hoursUsable && openActionable.length ? backlogHours / weeklyCap : null;
  const buckets = [[0, 7, '0-7 days'], [8, 14, '8-14'], [15, 30, '15-30'], [31, 60, '31-60'], [61, 1e9, '60+']]
    .map(([lo, hi, label]) => ({ label, count: openActionable.filter((w) => { const a = Math.floor(ageDays(w)); return a >= lo && a <= hi; }).length }));
  const agedShare = openActionable.length ? openActionable.filter((w) => ageDays(w) > S.agedDays).length / openActionable.length : null;

  // ---- risk ----
  const isOverdue = (w) => w.due != null && w.due < now;
  const overdueOpen = openAll.filter(isOverdue);
  const overdueShare = openAll.length ? overdueOpen.length / openAll.length : null;
  const highOpen = openActionable.filter((w) => w.priority === 'HIGH');
  const highStale = highOpen.filter((w) => ageDays(w) > S.highStaleDays);
  const highStaleShare = highOpen.length ? highStale.length / highOpen.length : null;
  const pmDue = all.filter((w) => w.type === 'PREVENTIVE' && w.due != null && w.due >= start && w.due < now);
  const pmOnTime = pmDue.filter((w) => w.status === 'DONE' && w.completed != null && w.completed <= w.due + (w.dueFull ? DAY : 0));
  const pmShare = pmDue.length >= 5 ? pmOnTime.length / pmDue.length : null;
  const reactive = created.filter((w) => w.type === 'REACTIVE').length, preventive = created.filter((w) => w.type === 'PREVENTIVE').length;

  // ---- trend (counts, last 90 days vs the 90 before; needs a window of 180+ days) ----
  let growth = null;
  if (windowDays >= 180) {
    const a = all.filter((w) => w.created >= now - 90 * DAY && w.created <= now).length;
    const b = all.filter((w) => w.created >= now - 180 * DAY && w.created < now - 90 * DAY).length;
    growth = b >= 20 ? (a - b) / b : null;
  }

  // ---- pressure index ----
  const T = S.thresholds;
  const capDrivers = [
    { name: 'Workload vs capacity (latest full month)', value: util, fmt: 'pct', score: score(util, T.utilization) },
    { name: 'Completed vs created (latest full month)', value: latest ? latest.completionRatio : null, fmt: 'pct', score: score(latest ? latest.completionRatio : null, T.completionRatio) },
  ];
  const backDrivers = [
    { name: 'Backlog in weeks of capacity', value: backlogWeeks, fmt: 'weeks', score: score(backlogWeeks, T.backlogWeeks) },
    { name: `Open orders older than ${S.agedDays} days`, value: agedShare, fmt: 'pct', score: score(agedShare, T.agedShare) },
  ];
  const riskDrivers = [
    { name: 'Open orders past their due date', value: overdueShare, fmt: 'pct', score: score(overdueShare, T.overdueShare) },
    { name: `HIGH priority open longer than ${S.highStaleDays} days`, value: highStaleShare, fmt: 'pct', score: score(highStaleShare, T.highStaleShare) },
    { name: 'Preventive work done by its due date', value: pmShare, fmt: 'pct', score: score(pmShare, T.pmOnTime) },
  ];
  const trendDrivers = [{ name: 'Demand growth, last 90 days vs the 90 before', value: growth, fmt: 'pct', score: score(growth, T.demandGrowth) }];
  const pillar = (key, label, drivers) => {
    const sc = drivers.map((d) => d.score).filter((x) => x != null);
    return { key, label, weight: S.weights[key], score: sc.length ? Math.max(...sc) : null, drivers };
  };
  const pillars = [pillar('capacity', 'Capacity pressure', capDrivers), pillar('backlog', 'Backlog health', backDrivers), pillar('risk', 'Service risk', riskDrivers), pillar('trend', 'Demand trend', trendDrivers)];
  const live = pillars.filter((p) => p.score != null);
  const wsum = sum(live.map((p) => p.weight));
  const index = live.length && wsum ? Math.round(sum(live.map((p) => p.score * p.weight)) / wsum) : null;
  const band = index == null ? null : S.bands.find(([max]) => index < max)[1];
  const lifeSafety = highOpen.length ? highStale.length : 0;

  // ---- headcount ----
  const baseMonths = full.slice(-3).filter((r) => r.demandHours != null);
  const demandHoursMonthly = baseMonths.length ? sum(baseMonths.map((r) => r.demandHours)) / baseMonths.length : null;
  const monthlyNeed = demandHoursMonthly != null ? demandHoursMonthly + backlogHours / S.backlogClearMonths : null;
  const fteNeeded = (p) => (monthlyNeed != null ? monthlyNeed / (PAID_HOURS_PER_MONTH * p * targetUtil) : null);
  const sensitivity = S.productiveSensitivity.concat(productive).filter((v, i, a) => a.indexOf(v) === i).sort((x, y) => x - y).map((p) => {
    const need = fteNeeded(p);
    return { productive: p, fteNeeded: round(need, 1), additional: need == null ? null : Math.max(0, Math.ceil(need - 0.0001) - fte) };
  });
  const throughput = {
    completedPerFtePerMonth: full.length ? round(sum(full.map((r) => r.completed)) / full.length / fte, 1) : null,
    createdPerFtePerMonth: full.length ? round(sum(full.map((r) => r.created)) / full.length / fte, 1) : null,
  };

  // ---- breakdowns ----
  const groupStats = (keyFn, limit) => {
    const keys = new Map();
    const slot = (k) => keys.get(k) || keys.set(k, { name: k, created: 0, completed: 0, open: 0, overdue: 0, cycle: [], oldest: 0, hours: 0, known: 0 }).get(k);
    for (const w of created) { const s = slot(keyFn(w)); s.created++; if (w.hrs.h != null) { s.hours += w.hrs.h; s.known++; } }
    for (const w of doneInWin) { const s = slot(keyFn(w)); s.completed++; s.cycle.push(cycleDays(w)); }
    for (const w of openAll) { const s = slot(keyFn(w)); s.open++; if (isOverdue(w)) s.overdue++; s.oldest = Math.max(s.oldest, Math.floor(ageDays(w))); }
    return [...keys.values()].sort((a, b) => (b.created + b.open) - (a.created + a.open)).slice(0, limit)
      .map((s) => ({ name: s.name, created: s.created, completed: s.completed, open: s.open, overdue: s.overdue, medianCycleDays: round(median(s.cycle), 1), oldestOpenDays: s.oldest, hours: round(s.hours, 0), hoursCoverage: s.created ? round(s.known / s.created, 2) : null }));
  };
  const byPriority = ['HIGH', 'MEDIUM', 'LOW', 'NONE'].map((p) => {
    const d = doneInWin.filter((w) => w.priority === p);
    return { priority: p, created: created.filter((w) => w.priority === p).length, open: openAll.filter((w) => w.priority === p).length, medianCycleDays: round(median(d.map(cycleDays)), 1), p90CycleDays: round(percentile(d.map(cycleDays), 0.9), 1) };
  });
  const oldestOpen = openActionable.slice().sort((a, b) => a.created - b.created).slice(0, 10)
    .map((w) => ({ id: w.seq, site: w.site, category: w.cat, priority: w.priority, ageDays: Math.floor(ageDays(w)), overdue: isOverdue(w) }));

  // ---- cost (cents -> dollars), orders created in the window ----
  const cost = { labor: round(sum(created.map((w) => w.laborCost)), 0), parts: round(sum(created.map((w) => w.partsCost)), 0), expenses: round(sum(created.map((w) => w.expenseCost)), 0) };

  // ---- data readiness ----
  const pc = (n, d) => (d ? round(n / d, 3) : null);
  const doneAll = doneInWin;
  const readiness = {
    createdInWindow: nCreated,
    withCategory: pc(created.filter((w) => w.hasCat).length, nCreated),
    withLocation: pc(created.filter((w) => w.hasLoc).length, nCreated),
    withPriority: pc(created.filter((w) => w.priority !== 'NONE').length, nCreated),
    withEstimate: pc(created.filter((w) => w.hadEst).length, nCreated),
    doneWithLoggedTime: pc(doneAll.filter((w) => w.hasTime).length, doneAll.length),
    laborSource: srcCount,
    grade, loggedShare: round(loggedShare, 3), loggedPlusEstimatedShare: round(loggedEstShare, 3), knownShare: round(knownShare, 3), hoursUsable,
  };

  const notComputed = [
    'Time in status, time to start, and reopen rate: MaintainX has no status-history endpoint. These need webhook events captured over time.',
    'Per-technician measures: deliberately left out of v1 (team and site level only).',
    'Hiring "trigger" (index at or above the line for three months running): needs the index at past dates, which needs status history. This is a single snapshot.',
  ];
  if (!hoursUsable) notComputed.push('Labor-hours measures (utilization, backlog weeks, headcount): too few orders have logged, estimated, or category-average hours to be useful. Throughput numbers are shown instead.');
  if (growth == null) notComputed.push('Demand growth: needs a 180-day or longer window with enough orders in the earlier 90 days.');
  if (pmShare == null) notComputed.push('Preventive-on-time: fewer than 5 preventive orders fell due in the window.');

  const warnings = [];
  if (placeholder) warnings.push(`Estimated times are not usable: ${Math.floor(placeholder.share * 100)}% of them are exactly ${round(placeholder.hours, 2)} hour(s), which looks like a default value. They have been ignored.`);
  if (!hoursUsable) warnings.push('There is not enough labor-hours data to size staffing. No utilization, backlog-hours or headcount figures are shown.');

  const ctx = { now, start, windowDays, rawCount: rawOrders.length, skipped, placeholder, truncated: !!opts.truncated, pacificYMD, rules: opts.rules, trendDept: opts.trendDept, forecastWeeks: opts.forecastWeeks };

  return {
    glance: glance(all, ctx), checks: checks(all, ctx), regression: regression(all, ctx),
    warnings, asOf: new Date(now).toISOString(), asOfPacific: pacificYMD(now), windowDays, skipped,
    inputs: { fte, productivePct: productive, targetUtil, paidHoursPerFtePerMonth: round(PAID_HOURS_PER_MONTH, 1) },
    headline: {
      ordersInWindow: all.length, created: nCreated, completed: doneInWin.length, openNow: openAll.length, actionable: openActionable.length, onHold: onHold.length,
      overdue: overdueOpen.length, highOpen: highOpen.length,
      completionRatio: nCreated ? round(doneInWin.length / nCreated, 3) : null,
      medianCycleDays: round(median(doneInWin.map(cycleDays)), 1), p90CycleDays: round(percentile(doneInWin.map(cycleDays), 0.9), 1),
      reactiveShare: reactive + preventive ? round(reactive / (reactive + preventive), 3) : null, preventiveShare: reactive + preventive ? round(preventive / (reactive + preventive), 3) : null,
    },
    index: { value: index, band, lifeSafetyFlag: lifeSafety, pillars, weights: S.weights, thresholds: S.thresholds },
    capacity: { fte, productive, capacityHoursPerMonth: round(capHours, 0), latestFullMonth: latest ? latest.month : null, utilization: round(util, 3), backlogHours: round(backlogHours, 0), backlogWeeks: round(backlogWeeks, 2), backlogUnknownOrders: openActionable.length - backlogKnown.length },
    months: rows, aging: buckets,
    headcount: { demandHoursMonthly: round(demandHoursMonthly, 0), backlogClearMonths: S.backlogClearMonths, monthlyNeedHours: round(monthlyNeed, 0), sensitivity, throughput, usable: hoursUsable && monthlyNeed != null },
    byPriority, byCategory: groupStats((w) => w.cat, 12), bySite: groupStats((w) => w.site, 60), oldestOpen, cost, readiness, notComputed,
  };
}

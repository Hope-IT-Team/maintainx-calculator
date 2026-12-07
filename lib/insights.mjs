// The questions page one answers (completion rate, who needs help, what shows up most, priority), the data
// checks, and the regression models.
//
// Category names in this account carry the department, the kind of work and the urgency, in two styles:
// "M - Cosmetic Standard" / "M - Cosmetic Urgent" and "M - Cosmetic - LEVEL 2". The MaintainX priority field is
// almost always blank, so department and urgency are read from the category name. Level names are shown as
// written. "M" and "V" are read as Maintenance and Vendor: an assumption, printed on the report.
import { linreg } from './stats.mjs';

const DAY = 864e5;
export const DEPT_NAMES = { IT: 'IT', M: 'Maintenance', V: 'Vendor' };
export const RULES = { lowCompletion: 0.85, agedDays: 30, agedShare: 0.25, slowFactor: 2, minWeeks: 12 };
const STRUCTURED = /^\s*([A-Za-z]{1,4})\s*-\s*(.+?)\s*$/;

export function parseCategory(name) {
  if (!name) return { dept: 'No category', trade: 'No category', level: 'Not stated', structured: false };
  const lvl = name.match(/\blevel\s*(\d)\b/i);
  const level = lvl ? `Level ${lvl[1]}` : /\b(urgent|emergency)\b/i.test(name) ? 'Urgent' : /\bstandard\b/i.test(name) ? 'Standard' : 'Not stated';
  const m = name.match(STRUCTURED);
  if (!m) return { dept: 'Other', trade: name.trim(), level, structured: false };
  const code = m[1].toUpperCase();
  let trade = m[2].replace(/-?\s*\blevel\s*\d\b/gi, '').replace(/\b(standard|urgent|emergency)\b/gi, '').replace(/^[\s-]+|[\s-]+$/g, '').replace(/\s{2,}/g, ' ');
  if (!trade || trade.toUpperCase() === code) trade = 'General';
  return { dept: DEPT_NAMES[code] || code, trade, level, structured: true };
}
export function classify(w) {
  const c = parseCategory(w.cats.find((x) => STRUCTURED.test(x)) ?? w.cats[0]);
  if (c.level === 'Not stated' && w.priority === 'HIGH') c.level = 'Urgent';
  c.workType = c.dept === 'No category' ? 'No category' : `${c.dept} · ${c.trade}`;
  return c;
}

const median = (a) => { if (!a.length) return null; const v = [...a].sort((x, y) => x - y); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const round = (x, p = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** p) / 10 ** p);
const ratio = (a, b) => (b ? round(a / b, 3) : null);
const isOpen = (w) => w.status === 'OPEN' || w.status === 'IN_PROGRESS';
const dropped = (w) => w.status === 'CANCELED' || w.status === 'SKIPPED';

// ---------- one row of figures per department / work type / priority / site ----------
function group(all, keyOf, { now, start, rules = RULES }) {
  const map = new Map();
  for (const w of all) {
    const k = keyOf(w);
    const g = map.get(k) || map.set(k, { name: k, opened: 0, done: 0, open: 0, hold: 0, old: 0, over3: 0, days: [] }).get(k);
    if (w.created >= start && w.created <= now && !dropped(w)) { g.opened++; if (w.status === 'DONE') g.done++; }
    if (isOpen(w)) { g.open++; const age = (now - w.created) / DAY; if (age > rules.agedDays) g.old++; if (age > 3) g.over3++; }
    if (w.status === 'ON_HOLD') g.hold++;
    if (w.status === 'DONE' && w.completed != null && w.completed >= start && w.completed <= now) g.days.push(Math.max(0, (w.completed - w.created) / DAY));
  }
  return [...map.values()].map((g) => ({ name: g.name, opened: g.opened, completion: ratio(g.done, g.opened), open: g.open, onHold: g.hold, over30: g.old, over3: g.over3, medianDays: round(median(g.days)), closed: g.days.length }))
    .filter((g) => g.opened || g.open || g.onHold);
}
function judge(row, overallMedian, rules) {
  const why = [];
  if (row.opened >= 10 && row.completion != null && row.completion < rules.lowCompletion) why.push(`${Math.round(row.completion * 100)}% completed`);
  if (row.open >= 5 && row.over30 / row.open >= rules.agedShare) why.push(`${row.over30} of ${row.open} open over ${rules.agedDays} days`);
  if (row.closed >= 10 && row.medianDays >= 3 && row.medianDays >= rules.slowFactor * (overallMedian || 0)) why.push(`${row.medianDays} days to close`);
  return { ...row, verdict: why.length >= 2 ? 'Needs help' : why.length ? 'Watch' : 'Keeping up', why: why.join('; '), flags: why.length };
}
const byNeed = (a, b) => b.flags - a.flags || b.over30 - a.over30 || b.open - a.open;

// ---------- the at-a-glance answers ----------
export function glance(all, ctx) {
  const { now, start, windowDays } = ctx;
  const rules = { ...RULES, ...(ctx.rules || {}) };
  const gctx = { ...ctx, rules };
  const opened = all.filter((w) => w.created >= start && w.created <= now && !dropped(w));
  const done = opened.filter((w) => w.status === 'DONE');
  const open = all.filter(isOpen);
  const closedDays = all.filter((w) => w.status === 'DONE' && w.completed != null && w.completed >= start && w.completed <= now).map((w) => Math.max(0, (w.completed - w.created) / DAY));
  const overallMedian = round(median(closedDays));
  const within7 = (from, to) => {
    const c = opened.filter((w) => w.created >= from && w.created < to && w.created <= now - 7 * DAY);
    return c.length >= 20 ? ratio(c.filter((w) => w.status === 'DONE' && w.completed != null && w.completed - w.created <= 7 * DAY).length, c.length) : null;
  };
  const headline = {
    opened: opened.length, done: done.length, completionRate: ratio(done.length, opened.length),
    open: open.length, onHold: all.filter((w) => w.status === 'ON_HOLD').length, over30: open.filter((w) => (now - w.created) / DAY > rules.agedDays).length,
    medianDays: overallMedian, within7: within7(start, now), within7Recent: within7(now - 35 * DAY, now - 7 * DAY), within7Before: within7(now - 119 * DAY, now - 35 * DAY),
  };
  const departments = group(all, (w) => w.c.dept, gctx).map((r) => judge(r, overallMedian, rules)).sort((a, b) => b.opened - a.opened);
  const types = group(all, (w) => w.c.workType, gctx).map((r) => judge(r, overallMedian, rules));
  // "No category" is a data problem (see data checks), not a team that needs help
  const help = types.filter((t) => t.flags > 0 && t.name !== 'No category').sort(byNeed).slice(0, 4);
  const common = [...types].sort((a, b) => b.opened - a.opened).slice(0, 6).map((t) => ({ ...t, share: ratio(t.opened, opened.length) }));
  const order = ['Urgent', 'Level 1', 'Level 2', 'Level 3', 'Standard', 'Not stated'];
  const rank = (n) => { const i = order.indexOf(n); return i < 0 ? order.length : i; };
  const priority = group(all, (w) => w.c.level, gctx).sort((a, b) => rank(a.name) - rank(b.name)).map((r) => ({ ...r, share: ratio(r.opened, opened.length) }));
  const sites = group(all, (w) => w.site, gctx).map((r) => judge(r, overallMedian, rules)).sort(byNeed);
  const fieldBlank = ratio(opened.filter((w) => w.priority === 'NONE').length, opened.length);

  const p = (x) => `${Math.round(x * 100)}%`;
  const n = (x) => x.toLocaleString('en-US');
  const bottomLine = [];
  if (headline.completionRate != null) bottomLine.push({ q: 'Completion rate', a: `${p(headline.completionRate)} (${n(headline.done)} of ${n(headline.opened)} opened in the last ${windowDays} days).${headline.within7Recent != null && headline.within7Before != null ? ` Closed within 7 days: ${p(headline.within7Recent)} lately, ${p(headline.within7Before)} before.` : ''}` });
  const needy = help.slice(0, 3);
  bottomLine.push({ q: 'Who needs help', a: needy.length ? `${needy.map((h) => `${h.name} (${h.why.split('; ').slice(0, 2).join(', ')})`).join('; ')}.` : 'No type of work trips the warning rules right now.' });
  if (common.length) bottomLine.push({ q: 'What shows up most', a: `${common.slice(0, 3).map((c) => `${c.name} ${p(c.share)}`).join(', ')}.` });
  const urgent = priority.find((r) => r.name === 'Urgent');
  bottomLine.push({ q: 'Priority', a: `${urgent ? `${n(urgent.opened)} Urgent; ${n(urgent.open)} still open, ${n(urgent.over3)} over 3 days.` : 'Nothing is marked Urgent.'}${fieldBlank != null && fieldBlank > 0.5 ? ` Read from category names (priority field blank on ${p(fieldBlank)}).` : ''}` });

  const oldest = open.slice().sort((a, b) => a.created - b.created).slice(0, 5).map((w) => ({ id: w.seq, site: w.site, workType: w.c.workType, level: w.c.level, ageDays: Math.floor((now - w.created) / DAY) }));
  return { rules, headline, bottomLine, departments, help, common, priority, sites, workTypes: [...types].sort((a, b) => b.opened - a.opened).slice(0, 12), allTypes: [...types].sort((a, b) => b.opened - a.opened), oldest };
}

// ---------- data validation ----------
export function checks(all, ctx) {
  const { now, rawCount, skipped, placeholder } = ctx;
  const done = all.filter((w) => w.status === 'DONE');
  const dupes = new Set();
  const sorted = [...all].sort((a, b) => (a.site + a.cat).localeCompare(b.site + b.cat) || a.created - b.created);
  for (let i = 1; i < sorted.length; i++) { const a = sorted[i - 1], b = sorted[i]; if (a.site === b.site && a.cat === b.cat && b.created - a.created <= 600000) dupes.add(b.id); }
  const rule = (dimension, check, severity, affects, fix, test, scope = all) => {
    const bad = scope.filter(test);
    return { dimension, check, failing: bad.length, share: ratio(bad.length, scope.length), result: bad.length ? severity : 'Pass', affects, fix, examples: bad.slice(0, 3).map((w) => w.seq) };
  };
  const rows = [
    rule('Validity', 'Completed before it was created', 'Error', 'Days to close', 'Correct the dates', (w) => w.completed != null && w.completed < w.created - 60000),
    rule('Validity', 'Created in the future', 'Error', 'All trends', 'Correct the date', (w) => w.created > now + DAY),
    rule('Validity', 'Estimate is one repeated default value', 'Error', 'Labor hours, headcount', 'Remove the default or enter real estimates', (w) => !!placeholder && w.defaultEst),
    rule('Validity', 'A single time entry over 16 hours', 'Warning', 'Labor hours', 'Check the entry', (w) => w.maxEntryH > 16),
    rule('Consistency', 'Marked done with no completion date', 'Error', 'Completion, days to close', 'Re-close the order', (w) => w.completed == null, done),
    rule('Consistency', 'Has a completion date but is not done', 'Warning', 'Completion rate', 'Confirm whether it was reopened', (w) => w.status !== 'DONE' && w.completed != null),
    rule('Consistency', 'Category not written "Dept - Type"', 'Warning', 'Department, priority', 'Rename the category', (w) => w.hasCat && !w.c.structured),
    rule('Completeness', 'No category', 'Warning', 'Department, work type, priority', 'Make category required', (w) => !w.hasCat),
    rule('Completeness', 'No location', 'Warning', 'Site tables', 'Make location required', (w) => !w.hasLoc),
    rule('Completeness', 'Priority field blank', 'Warning', 'Priority view', 'Set priority, or retire the field', (w) => w.priority === 'NONE'),
    rule('Completeness', 'No due date', 'Note', 'Past-due counts', 'Set due dates by priority', (w) => w.due == null),
    rule('Completeness', 'Done with no logged time', 'Warning', 'Labor hours, headcount', 'Log time when closing', (w) => !w.hasTime, done),
    rule('Timeliness', 'Open more than 90 days', 'Warning', 'Backlog', 'Close, cancel or reschedule', (w) => (isOpen(w) || w.status === 'ON_HOLD') && now - w.created > 90 * DAY),
    rule('Timeliness', 'Done within 5 minutes of creation', 'Note', 'Days to close', 'Likely entered after the work', (w) => w.completed != null && w.completed - w.created >= 0 && w.completed - w.created < 300000, done),
    rule('Uniqueness', 'Possible duplicate (same site and category within 10 minutes)', 'Note', 'Volume counts', 'Review before closing', (w) => dupes.has(w.id)),
  ];
  const inPeriod = all.filter((w) => w.created >= ctx.start && w.created <= now);
  const count = (f) => inPeriod.filter(f).length;
  const parts = [['done', count((w) => w.status === 'DONE')], ['open', count(isOpen)], ['on hold', count((w) => w.status === 'ON_HOLD')], ['cancelled or skipped', count(dropped)]];
  const accounted = parts.reduce((s, [, v]) => s + v, 0);
  const controls = [
    ['Rows received from MaintainX (two pulls)', rawCount],
    ['Same order in both pulls, counted once', rawCount - skipped - all.length],
    ['Deleted or unreadable, set aside', skipped],
    ['Distinct orders analysed', all.length],
    ['Opened in the period', inPeriod.length],
    ...parts.map(([k, v]) => [`of which ${k}`, v]),
    ['Unrecognised status', inPeriod.length - accounted],
  ];
  return { rows, controls, tiesOut: accounted === inPeriod.length && rawCount - skipped - all.length >= 0 };
}

// ---------- regression ----------
export function regression(everything, ctx) {
  const { now, start, truncated, pacificYMD } = ctx;
  // the trend can be read for one department; the forecast can look 4, 8 or 13 weeks ahead
  const departments = [...new Set(everything.map((w) => w.c.dept))].sort();
  const dept = departments.includes(ctx.trendDept) ? ctx.trendDept : 'All';
  const all = dept === 'All' ? everything : everything.filter((w) => w.c.dept === dept);
  const ahead = [4, 8, 13].includes(ctx.forecastWeeks) ? ctx.forecastWeeks : 4;
  if (truncated) return { available: false, dept, departments, ahead, reason: 'The pull was cut off, so weekly counts are incomplete. Choose a shorter period.' };
  const monday = (t) => { const d = new Date(`${pacificYMD(t)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const nextWeek = (key, k = 1) => { const d = new Date(`${key}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7 * k); return d.toISOString().slice(0, 10); };
  const bucket = new Map();
  const slot = (k) => bucket.get(k) || bucket.set(k, { week: k, created: 0, completed: 0, eligible: 0, fast: 0 }).get(k);
  for (const w of all) {
    if (w.created >= start && w.created <= now) { const s = slot(monday(w.created)); s.created++; if (!dropped(w)) { s.eligible++; if (w.status === 'DONE' && w.completed != null && w.completed - w.created <= 7 * DAY) s.fast++; } }
    if (w.status === 'DONE' && w.completed != null && w.completed >= start && w.completed <= now) slot(monday(w.completed)).completed++;
  }
  const first = nextWeek(monday(start)), thisWeek = monday(now);
  let weeks = [];
  for (let k = first; k < thisWeek; k = nextWeek(k)) weeks.push(bucket.get(k) || { week: k, created: 0, completed: 0, eligible: 0, fast: 0 });
  const typical = median(weeks.map((w) => w.created)) || 0;
  while (weeks.length && weeks[0].created < typical * 0.5) weeks = weeks.slice(1); // start-up weeks would fake a rising trend
  if (weeks.length < RULES.minWeeks) return { available: false, dept, departments, ahead, reason: `Only ${weeks.length} usable full weeks. At least ${RULES.minWeeks} are needed.` };

  const x = weeks.map((_, i) => i);
  const trend = linreg(x, weeks.map((w) => w.created));
  const pace = linreg(weeks.map((w) => w.created), weeks.map((w) => w.completed));
  const old = weeks.filter((w) => nextWeek(w.week) <= pacificYMD(now - 7 * DAY) && w.eligible >= 10); // every order has had a full week
  const load = old.length >= RULES.minWeeks ? linreg(old.map((w) => w.created), old.map((w) => (w.fast / w.eligible) * 100)) : null;

  const sig = (m) => m && m.p < 0.05;
  const avg = weeks.reduce((s, w) => s + w.created, 0) / weeks.length;
  const row = (name, question, m, digits, reading) => (m ? {
    name, question, n: m.n, slope: round(m.slope, digits), ciLow: round(m.ciLow, digits), ciHigh: round(m.ciHigh, digits), r2: round(m.r2, 2), p: m.p < 0.001 ? 0.001 : round(m.p, 3), pBelow: m.p < 0.001,
    durbinWatson: round(m.durbinWatson, 1), cautious: m.durbinWatson != null && (m.durbinWatson < 1.3 || m.durbinWatson > 2.7), significant: sig(m), reading,
  } : null);
  const models = [
    row('Incoming work over time', 'Is the weekly volume rising?', trend, 2,
      sig(trend) ? `Yes: weekly volume is ${trend.slope > 0 ? 'rising' : 'falling'} by about ${Math.abs(round(trend.slope * 4.33, 0))} orders each month.` : `No clear trend. Weekly volume holds around ${Math.round(avg)} orders.`),
    row('Completions vs arrivals', 'Do we keep pace in busy weeks?', pace, 2,
      sig(pace) ? `Each extra order arriving in a week goes with ${round(pace.slope, 2)} more completed that week. 1.00 would be keeping full pace.` : 'No measurable link between what arrives and what gets finished in the same week.'),
    row('Speed vs workload', 'Are busy weeks slower?', load, 3,
      load && sig(load) && load.slope < 0 ? `Yes: every 100 extra orders in a week goes with ${Math.abs(round(load.slope * 100, 0))} points fewer closed within 7 days. A sign of a capacity limit.`
        : load && sig(load) ? 'No: busier weeks were not slower.' : 'No measurable slowdown in busy weeks.'),
  ].filter(Boolean);

  const forecast = Array.from({ length: ahead }, (_, i) => i).map((i) => { const f = trend.predict(weeks.length + i); return { week: nextWeek(weeks[weeks.length - 1].week, i + 1), expected: Math.round(f.fit), low: Math.max(0, Math.round(f.low)), high: Math.round(f.high) }; });
  return { available: true, dept, departments, ahead, weeksUsed: weeks.length, from: weeks[0].week, to: weeks[weeks.length - 1].week, series: weeks.map((w, i) => ({ week: w.week, created: w.created, completed: w.completed, fit: round(trend.intercept + trend.slope * i, 1) })), models, forecast };
}

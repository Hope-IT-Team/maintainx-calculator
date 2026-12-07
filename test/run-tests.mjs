// Tests for the MaintainX Calculator. Run: npm test
// What they prove (and do not): the KPI maths on hand-checked inputs, and that the pull path is read-only,
// sends the key, never leaks it, copes with paging and a 429, and refuses cross-site calls. They run against
// a FAKE MaintainX. Nothing here talks to the real MaintainX; that can only be checked with a real key.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { analyze, pacificMonth, median, score, normalise } from '../lib/kpi.mjs';
import { sampleOrders, liveShapedOrders } from './sample.mjs';
import { linreg, tPValue, tCritical } from '../lib/stats.mjs';
import { parseCategory } from '../lib/insights.mjs';
import { drawReport } from '../lib/draw.mjs';
import { workload, productiveHours } from '../lib/workload.mjs';
import { clean, DEFAULTS } from '../lib/assumptions.mjs';
import os from 'node:os';
import { rmSync } from 'node:fs';
const ASSUME = path.join(os.tmpdir(), `mx-assume-${process.pid}.json`);
import { hiring, hiringIndex, scoreMonths, complexity, SCORE, band } from '../lib/hiring.mjs';
import { resolveBase, redact, OFFICIAL_BASE } from '../lib/mx-client.mjs';
import { startFake } from './fake-mx.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, failn = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log('  PASS', name); } else { failn++; console.log('  FAIL', name, detail); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`);

// ---------- 1. KPI maths on small, hand-checkable inputs ----------
console.log('KPI engine');
eq(pacificMonth('2026-11-01T06:30:00Z'), '2026-10', 'a UTC stamp just after midnight UTC on 1 Nov is still October in Pacific');
eq(pacificMonth('2026-11-01T08:30:00Z'), '2026-11', 'and 08:30Z on 1 Nov is November in Pacific');
eq(median([3, 1, 2]), 2, 'median odd'); eq(median([4, 1, 2, 3]), 2.5, 'median even'); eq(median([]), null, 'median empty');
eq(score(0.9, { fine: 0.8, bad: 1.1 }), 33, 'score rises between fine and bad');
eq(score(0.9, { fine: 1.0, bad: 0.8 }), 50, 'score works when "bad" is the smaller number');
eq(score(5, { fine: 1, bad: 2 }), 100, 'score clamps at 100'); eq(score(null, { fine: 1, bad: 2 }), null, 'score of nothing is nothing');

const NOW = new Date('2026-12-03T20:00:00Z');
const mk = (id, over) => ({ id, sequentialId: id, status: 'DONE', priority: 'MEDIUM', type: 'REACTIVE', createdAt: '2026-11-10T18:00:00Z', completedAt: '2026-11-12T18:00:00Z', categories: ['Plumbing'], location: { id: 1, name: 'Site X' }, times: [], ...over });
const tiny = [
  mk(1, { times: [{ type: 'TIME', durationTotal: 7200, rowTotal: 6000 }] }),                // 2.0 h logged, $60
  mk(2, { times: [{ type: 'TIME', durationTotal: 3600, rowTotal: 3000 }] }),                // 1.0 h
  mk(3, { times: [{ type: 'TIME', durationTotal: 10800, rowTotal: 9000 }] }),               // 3.0 h  -> category median 2.0 h
  mk(4, { status: 'OPEN', completedAt: null, createdAt: '2026-11-20T18:00:00Z' }),          // no hours: should take the category average (2.0 h)
  mk(5, { status: 'OPEN', completedAt: null, createdAt: '2026-10-01T18:00:00Z', priority: 'HIGH', dueDate: '2026-10-03T18:00:00Z' }), // old, HIGH, overdue
  mk(6, { status: 'ON_HOLD', completedAt: null }),
  mk(3, { times: [{ type: 'TIME', durationTotal: 10800, rowTotal: 9000 }] }),               // duplicate id 3 (the two pulls overlap)
];
const R = analyze(tiny, { now: NOW, windowDays: 90, fte: 2, productivePct: 0.65, targetUtil: 0.85 });
eq(R.headline.ordersInWindow, 6, 'duplicate ids are merged');
eq(R.headline.completed, 3, 'three completed in the window');
eq(R.headline.actionable, 2, 'two open and not on hold'); eq(R.headline.onHold, 1, 'one on hold');
eq(R.headline.overdue, 1, 'one open order is past due');
eq(R.readiness.laborSource.logged, 3, 'three orders have logged time');
eq(R.readiness.laborSource['category average'], 3, 'the other three take the category average');
eq(R.cost.labor, 180, 'logged labor cost adds up in dollars (cents / 100)');
eq(R.capacity.backlogHours, 4, 'backlog hours = two open orders at the 2.0 h category median');
eq(R.oldestOpen[0].id, 5, 'oldest open order is first');
ok(R.index.lifeSafetyFlag === 1, 'a HIGH order open more than 3 days raises the safety flag');
ok(!JSON.stringify(R).includes('title'), 'the report never carries order titles');
const norm = normalise({ id: 9, createdAt: '2026-11-01T00:00:00Z', times: [{ type: 'TIME', durationTotal: 3600 }], expenditures: [{ type: 'TIME', durationTotal: 3600 }, { type: 'PART', rowTotal: 500 }] });
eq(norm.loggedH, 1, 'time is taken from one array, never added across arrays'); eq(norm.partsCost, 5, 'a part cost is read from the other array');
ok(normalise({ id: 1, createdAt: 'nonsense' }) === null, 'an order with an unreadable date is skipped, not guessed');
ok(normalise({ id: 1, createdAt: '2026-11-01T00:00:00Z', deletedAt: '2026-11-02T00:00:00Z' }) === null, 'a deleted order is skipped');

const S = sampleOrders({ now: NOW });
const RS = analyze(S, { now: NOW, windowDays: 180, fte: 10, productivePct: 0.65, targetUtil: 0.85 });
ok(RS.index.value != null && RS.headcount.usable, 'the sample set produces an index and a headcount view');
ok(RS.headcount.sensitivity.length >= 4, 'sensitivity table has its rows');
const lo = analyze(S.map((o) => ({ ...o, times: [], expenditures: [], estimatedTime: null })), { now: NOW, windowDays: 180, fte: 10, productivePct: 0.65, targetUtil: 0.85 });
ok(lo.readiness.grade === 'C' && !lo.headcount.usable, 'with no labor data at all the app drops to throughput-only and grades C');
ok(lo.notComputed.some((t) => t.includes('Labor-hours')), 'and says so in "not computed"');
// Seen in the first live pull (2026-12-07): every order carried the same estimate and the staffing figures were noise.
const flat = analyze(S.map((o) => ({ ...o, times: [], expenditures: [], estimatedTime: 3600 })), { now: NOW, windowDays: 180, fte: 25, productivePct: 0.65, targetUtil: 0.95 });
ok(flat.readiness.grade === 'C' && !flat.headcount.usable && flat.capacity.utilization == null && flat.capacity.backlogWeeks == null, 'one identical estimate everywhere is treated as a default: grade C, no utilization, no headcount');
ok(flat.warnings.some((w) => /look(s)? like a default/.test(w)) && flat.readiness.withEstimate > 0.9, 'and the report says why, while still showing the field was filled');
ok(RS.warnings.length === 0, 'varied estimates raise no warning');
eq(resolveBase({ MX_TEST_BASE: 'http://evil.example/v1' }), OFFICIAL_BASE, 'a non-local base override is ignored');
eq(resolveBase({ MX_TEST_BASE: 'http://127.0.0.1:5555/v1' }), 'http://127.0.0.1:5555/v1', 'a 127.0.0.1 override is allowed (tests only)');
ok(!redact('failed for secret-key-12345 here', 'secret-key-12345').includes('secret-key-12345'), 'redact removes the key from a message');


// Regression: the page's content security policy blocks style="" attributes, so a script that writes them
// shows bars with no width and floods the console (found by looking at the real screen, 2026-12-03).
import { readFileSync } from 'node:fs';
ok(!/style\s*=/.test(readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8').replace(/el\.style\.(width|background)/g, '')), 'the page script writes no inline style attributes (CSP would block them)');
ok(!/style\s*=/.test(readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')), 'the page HTML has no inline style attributes');
ok(!/style\s*=/.test(readFileSync(path.join(ROOT, 'public', 'views.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '')), 'the views write no inline style attributes');

// ---------- regression maths against textbook values ----------
console.log('Regression');
const near = (a, b, tol = 0.001) => Math.abs(a - b) <= tol;
const m = linreg([1, 2, 3, 4, 5], [2, 4, 5, 4, 5]);
ok(near(m.slope, 0.6) && near(m.intercept, 2.2) && near(m.r2, 0.6), 'slope 0.6, intercept 2.2, R-squared 0.6 on the textbook five points', JSON.stringify(m));
ok(near(m.p, 0.1241, 0.0005) && near(m.ciLow, -0.3002, 0.001) && near(m.ciHigh, 1.5002, 0.001), 'p-value 0.124 and 95% interval -0.30 to 1.50', `${m.p} ${m.ciLow} ${m.ciHigh}`);
ok(near(m.durbinWatson, 2.0167, 0.001), 'Durbin-Watson 2.02');
ok(near(tCritical(10), 2.228, 0.001) && near(tCritical(60), 2.000, 0.001) && near(tPValue(2.228, 10), 0.05, 0.0003), 'Student t critical values match the table');
const pr = m.predict(6);
ok(near(pr.fit, 5.8) && pr.low < 5.8 - 2 && pr.high > 5.8 + 2, 'a prediction carries a wide interval from five points');
ok(linreg([2, 2, 2], [1, 2, 3]) === null && linreg([1, 2], [1, 2]) === null, 'no fit is invented from a constant or from two points');

console.log('Departments, checks and models');
eq(parseCategory('M - Cosmetic Standard'), { dept: 'Maintenance', trade: 'Cosmetic', level: 'Standard', structured: true }, 'old style category');
eq(parseCategory('M - Plumbing - LEVEL 2'), { dept: 'Maintenance', trade: 'Plumbing', level: 'Level 2', structured: true }, 'LEVEL style category');
eq(parseCategory('IT - Standard IT'), { dept: 'IT', trade: 'General', level: 'Standard', structured: true }, 'IT general');
eq(parseCategory('V - Pest Urgent'), { dept: 'Vendor', trade: 'Pest', level: 'Urgent', structured: true }, 'vendor urgent');
eq(parseCategory(undefined).dept, 'No category', 'no category');
const L = analyze(liveShapedOrders({ now: NOW }), { now: NOW, windowDays: 365, fte: 25, productivePct: 0.65, targetUtil: 0.95 });
const G = L.glance;
ok(G.bottomLine.map((b) => b.q).join('|') === 'Completion rate|Who needs help|What shows up most|Priority', 'page one answers the four questions, in that order');
ok(G.headline.completionRate > 0.8 && G.headline.completionRate <= 1 && G.departments.some((d) => d.name === 'Vendor'), 'completion rate and departments are computed');
ok(G.help.length > 0 && G.help.every((h) => h.verdict !== 'Keeping up' && h.why), 'work needing help is listed with the reason');
ok(G.priority.map((p) => p.name).includes('Level 2') && G.priority.map((p) => p.name).includes('Urgent'), 'priority levels are shown as named in the categories');
ok(L.checks.tiesOut && L.checks.controls.length >= 9, 'control totals tie out');
ok(L.checks.rows.find((c) => c.check.startsWith('Estimate is')).result === 'Error', 'the default estimate is reported as a data error');
const faulty = analyze([mk(1, { completedAt: '2026-11-01T00:00:00Z' }), mk(2, { completedAt: null }), mk(3, { categories: [], location: null })], { now: NOW, windowDays: 90, fte: 2, productivePct: 0.65, targetUtil: 0.85 });
const res = Object.fromEntries(faulty.checks.rows.map((c) => [c.check, c.failing]));
ok(res['Completed before it was created'] === 1 && res['Marked done with no completion date'] === 1 && res['No category'] === 1 && res['No location'] === 1, 'seeded data faults are each counted', JSON.stringify(res));
ok(L.regression.available && L.regression.weeksUsed >= 45 && L.regression.models.length === 3, 'a year of data gives three models', `${L.regression.weeksUsed}`);
const t = L.regression.models[0];
ok(t.significant && t.slope > 0 && /rising/.test(t.reading), 'a built-in rise in volume is detected', t.reading);
ok(L.regression.forecast.length === 4 && L.regression.forecast.every((f) => f.low <= f.expected && f.expected <= f.high), 'four forecast weeks, each with a range');
ok(!analyze(liveShapedOrders({ now: NOW }), { now: NOW, windowDays: 365, fte: 25, productivePct: 0.65, targetUtil: 0.95, truncated: true }).regression.available, 'no regression on a cut-off pull');
ok(!analyze(S, { now: NOW, windowDays: 30, fte: 10, productivePct: 0.65, targetUtil: 0.85 }).regression.available, 'no regression on a few weeks');

console.log('Hiring model, against its worked examples');
eq(hiringIndex({ completion: SCORE.completion(0.87), backlog: SCORE.backlog(0.15), time: SCORE.time(1.40), workload: SCORE.workload(1.20), growth: SCORE.growth(0.12) }), 95, 'the worked example inputs give an index of 95');
eq(band(95), 'Priority staffing assessment', 'and that band');
ok(Math.abs(820 / 55 - 14.91) < 0.005 && Math.ceil(820 / 55) - 13 === 2, 'headcount example: 14.91 needed, 2 hires over 13');
eq([[200, 'General maintenance'], [100, 'Minor repairs'], [80, 'Doors and hardware'], [100, 'Plumbing'], [60, 'Electrical'], [40, 'HVAC'], [20, 'Major repairs']].reduce((s, [q, t]) => s + q * complexity(t), 0), 900, 'the weighted-workload example totals 900 units');
eq([SCORE.completion(1), SCORE.completion(0.99), SCORE.completion(0.89), SCORE.backlog(0), SCORE.backlog(0.1), SCORE.time(1.1), SCORE.time(1.31), SCORE.growth(0.049), SCORE.growth(0.15)], [0, 50, 100, 0, 50, 0, 100, 0, 50], 'cut-offs sit where the model puts them');
// the model's Jan to Sep illustration, 10 staff, 55 sustainable
const EXAMPLE = [[510, 515, 2.1], [530, 525, 2.2], [550, 545, 2.3], [580, 565, 2.5], [620, 580, 3.1], [680, 590, 4.2], [730, 600, 5.3], [780, 610, 6.8], [820, 615, 8.1]];
let open = 100;
const jm = EXAMPLE.map(([submitted, completed, medianDays], i) => { open += submitted - completed; return { month: `m${i}`, submitted, completed, backlogEnd: open, medianDays }; });
const js = scoreMonths(jm, { fte: 10, perFte: 55, baselineDays: 2.2 });
ok(js[1].index <= 40 && js[8].index === 100, 'quiet early months score low, the overloaded September scores 100', js.map((m) => m.index).join(' '));
ok(js.slice(-3).every((m) => m.index >= 70), 'and the last three months hold above 70, which is the trigger');

const yearOfOrders = liveShapedOrders({ now: NOW });
const F = hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25 });
ok(F.available && F.dept === 'Maintenance' && F.departments.includes('IT'), 'only maintenance orders are counted by default');
ok(F.history.length >= 10 && F.history.every((h) => h.submitted > 0) && F.indicators.length === 5, 'a year gives a month-by-month index');
ok(F.perFte > 0 && F.required > 0 && F.forecast.length === 6, 'staff needed and a six-month forecast');
const all_ = hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, dept: 'All' });
ok(all_.demand > F.demand, 'counting every department raises demand');
const grow = hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, perFte: F.perFte, growthPct: 50, newSites: 5, siteSize: 'large', months: 12 });
ok(grow.forecast.length === 12 && grow.forecast[11].staffNeeded > F.forecast[5].staffNeeded && grow.forecast[11].hires >= 1, 'turning up growth and adding sites raises staff needed', JSON.stringify([F.forecast[5], grow.forecast[11]]));
ok(hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, perFte: F.perFte * 3 }).required < F.required, 'a higher sustainable rate needs fewer people');
ok(!hiring(yearOfOrders, { now: NOW, windowDays: 90, fte: 25 }).available, 'ninety days is not enough for the signal');

console.log('Workload method');
eq(Math.round(productiveHours(DEFAULTS)), 1314, 'the default technician year is (2080 - 304) x 74% = 1314 hours');
const order = (id, month, cat, extra = {}) => ({ id, sequentialId: id, status: 'DONE', priority: 'NONE', type: 'REACTIVE', createdAt: `2026-${month}-10T18:00:00Z`, completedAt: `2026-${month}-12T18:00:00Z`, categories: [cat], location: { id: 1, name: 'S' }, ...extra });
const tinyWork = [];
let oid = 1;
for (const month of ['09', '10', '11']) {
  for (let i = 0; i < 100; i++) tinyWork.push(order(oid++, month, 'M - Plumbing Standard'));
  for (let i = 0; i < 50; i++) tinyWork.push(order(oid++, month, 'M - Cosmetic Standard'));
  for (let i = 0; i < 30; i++) tinyWork.push(order(oid++, month, 'IT - Standard IT'));
  for (let i = 0; i < 20; i++) tinyWork.push({ ...order(oid++, month, 'x'), categories: [] });
}
const wl = (assumptions, extra = {}) => workload(tinyWork, { now: NOW, windowDays: 120, fte: 3, assumptions, ...extra });
const none = wl({});
ok(none.dept === 'Maintenance' && none.ordersPerMonth === 150 && !none.complete && none.technicians === null && none.atLeast === 0, 'no hours entered: maintenance orders counted, no headcount');
const half = wl({ hours: { 'Maintenance · Cosmetic': { hours: 3 } } });
ok(!half.complete && half.technicians === null && half.atLeast > 1, 'a third of orders covered: still no headcount, only an at-least figure');
const both = { hours: { 'Maintenance · Plumbing': { hours: 2, measured: true }, 'Maintenance · Cosmetic': { hours: 1 } } };
const full = wl(both);
ok(full.complete && full.orderHours === 250 && full.monthlyHours === 250 && full.technicians === 2.3 && full.hires === 0, '100 x 2h + 50 x 1h = 250 h; / 109.5 = 2.3 technicians', JSON.stringify([full.orderHours, full.technicians]));
ok(Math.abs(full.measuredShare - 0.667) < 0.001, 'two thirds of orders rest on measured hours');
const busy = wl({ ...both, contractorPct: 20, pmHoursMonth: 100, turnsMonth: 10, turnHours: 4, onCallHoursMonth: 20, units: 500 });
ok(busy.contractorHours === 50 && busy.extraHours === 160 && busy.monthlyHours === 360 && busy.hires === 1, '250 - 20% contractors + 100 + 40 + 20 = 360 h, so one short of 3.3', JSON.stringify([busy.monthlyHours, busy.technicians]));
ok(busy.low < busy.technicians && busy.technicians < busy.high && busy.ratios.per50 === 10 && busy.ratios.per100 === 5, 'a range, and the unit ratios');
ok(wl({ ...both, includeNoCategory: true }).ordersPerMonth === 170, 'orders with no category can be counted');
const logged = workload(tinyWork.map((o) => (o.categories[0] === 'M - Plumbing Standard' ? { ...o, times: [{ type: 'TIME', durationTotal: 5400 }] } : o)), { now: NOW, windowDays: 120, fte: 3, assumptions: { hours: { 'Maintenance · Cosmetic': { hours: 1 } } } });
ok(logged.complete && logged.rows[0].source === 'logged in MaintainX' && logged.rows[0].hours === 1.5, 'logged time is used by itself once there is enough of it');
const dirty = clean(JSON.parse('{"travelPct": 500, "paidHours": "abc", "units": 12, "hours": {"a": {"hours": -1}, "__proto__": {"hours": 2}, "b": {"hours": "3", "measured": "yes"}}}'));
ok(dirty.travelPct === 10 && dirty.paidHours === 2080 && dirty.units === 12 && Object.keys(dirty.hours).join() === 'b' && dirty.hours.b.measured === false, 'bad saved values fall back to defaults');
const flatF = hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, growthPct: 0 });
ok(flatF.forecast[0].staffNeeded === flatF.required, 'with no growth, month 1 of the forecast equals staff needed now', `${flatF.forecast[0].staffNeeded} vs ${flatF.required}`);

console.log('Workload and How it works screens');
const V = await (await import('../lib/draw.mjs')).loadViews();
const wdata = { meta: { notes: [] }, report: L, hiring: F, workload: workload(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, assumptions: both }), site: '' };
const clean_ = (html) => !/undefined|NaN|\[object /.test(html);
ok(clean_(V.workload(wdata)) && V.workload(wdata).includes('data-wt="Maintenance · Plumbing"') && V.workload(wdata).includes('No headcount yet'), 'the workload screen offers a box for each kind of work');
const how = V.methods(wdata);
ok(clean_(how) && how.includes('With your figures') && how.includes('Technicians needed  = work a month') && how.includes(`Index = <b>${F.index}</b>`), 'How it works shows the equations with the current figures');
ok(clean_(V.methods(null)) && V.methods(null).includes('How a report is made') && !V.methods(null).includes('With your figures'), 'and can be read before any pull');
ok(!/joon|emerald/i.test(how + V.workload(wdata) + V.report(wdata, { methods: true })), 'no personal names appear on screen or in the PDF');
const withMethods = V.report(wdata, { methods: true });
ok(clean_(withMethods) && withMethods.includes('How the numbers are calculated') && !V.report(wdata, {}).includes('How the numbers are calculated') && withMethods.includes('Workload: technicians needed'), 'the PDF carries the workload page, and the equations only when asked');
const guessed = { ...wdata, workload: workload(tinyWork, { now: NOW, windowDays: 120, fte: 25, assumptions: { hours: { 'Maintenance · Plumbing': { hours: 2 }, 'Maintenance · Cosmetic': { hours: 1 } } } }) };
ok(V.workload(guessed).includes('A draft, not a finding') && V.workload(guessed).includes('likely low') && V.workload(guessed).includes('Technicians (draft)'), 'a headcount from estimates with no other work is labelled a draft');
const solid = { ...wdata, workload: workload(tinyWork, { now: NOW, windowDays: 120, fte: 3, assumptions: { pmHoursMonth: 50, hours: { 'Maintenance · Plumbing': { hours: 2, measured: true }, 'Maintenance · Cosmetic': { hours: 1, measured: true } } } }) };
ok(!V.workload(solid).includes('A draft, not a finding'), 'measured hours with other work counted are not');
rmSync(ASSUME, { force: true });

console.log('Dashboard sections');
const views = await (await import('../lib/draw.mjs')).loadViews();
const dash = { meta: { notes: [] }, report: L, hiring: F, site: '' };
for (const name of ['overview', 'hiring', 'trends', 'sites', 'work', 'quality']) {
  const html = views[name](dash, {});
  ok(html.length > 300 && !/undefined|NaN|\[object /.test(html), `the ${name} section draws cleanly`, (html.match(/.{40}(undefined|NaN|\[object ).{20}/) || [''])[0]);
}
ok(views.overview(dash).includes('Needs your attention') && views.overview(dash).includes('Completion rate'), 'the overview leads with what needs attention');
const one = views.sites(dash, { status: 'Needs help' });
ok(!one.includes(`pill ok">Keeping up`) && one.includes("Keeping up"), "the site filter lists only the chosen status (the count cards still show all)");
ok(views.sites(dash, { query: 'zzz-no-such-site' }).includes('No site matches those settings.'), 'a search with no match says so');
ok(views.hiring({ ...dash, hiring: null, site: 'X' }).includes('whole team'), 'a single site explains why there is no hiring signal');
const trimmed = views.report(dash, { sites: false, quality: false, work: false });
ok(trimmed.includes('At a glance') && trimmed.includes('Hiring signal and forecast') && !trimmed.includes('Data checks') && !trimmed.includes('Types of work'), 'the PDF leaves out the sections that are unticked');
const strict = analyze(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, productivePct: 0.65, targetUtil: 0.95, rules: { lowCompletion: 0.99, agedDays: 7, agedShare: 0.05, slowFactor: 1.2 }, trendDept: 'IT', forecastWeeks: 13 });
ok(strict.glance.departments.filter((d) => d.verdict === 'Needs help').length > L.glance.departments.filter((d) => d.verdict === 'Needs help').length && strict.glance.headline.over30 >= L.glance.headline.over30, 'stricter rules flag more departments');
ok(strict.regression.dept === 'IT' && strict.regression.forecast.length === 13, 'the trend can be read for one department and looked further ahead');
const harder = hiring(yearOfOrders, { now: NOW, windowDays: 365, fte: 25, trigger: 40, triggerMonths: 1 });
ok(harder.trigger === 40 && harder.triggerMonths === 1, 'the hiring trigger can be set');

console.log('The page draws the report');
{
  const { html, errors } = await drawReport({ meta: { notes: [] }, report: L, hiring: F });
  ok(html.includes('Hiring signal and forecast') && html.includes('Hiring signal</th>') && !errors.length && !/undefined|NaN/.test(html), 'the hiring page and its line on page one draw cleanly', (html.match(/.{40}(undefined|NaN).{20}/) || [''])[0]);
}
const META = { source: 'live', notes: [], ordersFetched: 1, pages: 1, seconds: 1 };
for (const [label, rep] of [
  ['no usable hours, full regression', L],
  ['usable hours (staff table shown)', RS],
  ['too little history (no regression)', analyze(S, { now: NOW, windowDays: 30, fte: 10, productivePct: 0.65, targetUtil: 0.85 })],
]) {
  const { html, errors } = await drawReport({ meta: META, report: rep });
  ok(html.includes('At a glance') && html.includes('Data checks') && !errors.length && !/undefined|NaN|\[object /.test(html), `draws cleanly: ${label}`, errors.join(' ') || (html.match(/.{40}(undefined|NaN|\[object ).{20}/) || [''])[0]);
}
const drawn = (await drawReport({ meta: META, report: L })).html;
ok(drawn.indexOf('Completion rate') < drawn.indexOf('Trend and regression') && drawn.indexOf('Who needs help') < drawn.indexOf('Trend and regression') && drawn.indexOf('What shows up most') < drawn.indexOf('Trend and regression') && drawn.indexOf('<h3>Priority</h3>') < drawn.indexOf('Trend and regression'), 'all four answers are drawn before the second page');
ok(!/Staff needed/.test(drawn) && /Staff needed/.test((await drawReport({ meta: META, report: RS })).html), 'the staff table appears only when hours are usable');

// ---------- 2. the server, against the fake MaintainX ----------
function call(port, method, urlPath, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, text: t, json: j }); });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
function startApp(port, env) {
  return new Promise((resolve, reject) => {
    const log = []; const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, MAINTAINX_API_KEY: '', MXC_KEYCHAIN: '/nonexistent/test.keychain', ASSUMPTIONS_FILE: ASSUME, PORT: String(port), ...env } });
    child.stdout.on('data', (d) => { log.push(String(d)); if (String(d).includes('MaintainX Calculator: http')) resolve({ child, log }); });
    child.stderr.on('data', (d) => log.push(String(d)));
    child.on('error', reject); setTimeout(() => reject(new Error('server did not start')), 8000);
  });
}
const J = { 'Content-Type': 'application/json' };
const KEY = 'TESTKEY-abcdefghijklmnop-0123456789';

console.log('Server against a fake MaintainX');
const fake = await startFake({ orders: S, token: KEY, rateLimitOnRequest: 3 });
const base = `http://127.0.0.1:${fake.port}/v1`;
const A = await startApp(3411, { MX_TEST_BASE: base });
const settings = { windowDays: 180, fte: 10, productivePct: 65, targetUtil: 85 };

const page = await call(3411, 'GET', '/', { headers: { Host: 'localhost:3411' } });
ok(page.status === 200 && page.text.includes('type="password"'), 'the page loads and the key box is a password field');
ok(/default-src 'none'/.test(page.headers['content-security-policy'] || ''), 'pages carry a strict content security policy');

const t0 = Date.now();
const live = await call(3411, 'POST', '/api/pull', { body: { ...settings, apiKey: KEY }, headers: { ...J, Host: 'localhost:3411' } });
ok(live.status === 200 && live.json && live.json.meta.source === 'live', 'a live pull succeeds', live.text.slice(0, 200));
ok(live.json.meta.ordersFetched >= S.filter((o) => o.updatedAt >= new Date(NOW.getTime() - 180 * 864e5).toISOString()).length - 400, 'it paged through the orders (more than one page of 200)');
ok(live.json.meta.pages > 3, 'at least four pages were read', `pages ${live.json.meta.pages}`);
ok(live.json.meta.notes.some((n) => n.includes('slow down')) && Date.now() - t0 >= 1000, 'a 429 was waited out (Retry-After) and the pull carried on');
const direct = analyze(S, { now: new Date(), windowDays: 180, fte: 10, productivePct: 0.65, targetUtil: 0.85 });
ok(Math.abs(live.json.report.headline.created - direct.headline.created) <= 3, 'orders created matches the same data analysed directly', `${live.json.report.headline.created} vs ${direct.headline.created}`);
eq(live.json.report.headline.actionable, direct.headline.actionable, 'open-now count includes old open orders (the second pull)');
ok(fake.seen.every((r) => r.method === 'GET'), 'every request to MaintainX was a GET');
ok(fake.seen.every((r) => r.auth === `Bearer ${KEY}`), 'every request carried the key as a bearer token');
ok(fake.seen.every((r) => r.path === '/v1/workorders'), 'only the work orders endpoint was used (no users, no emails, no phone numbers)');
ok(fake.seen.some((r) => r.query.includes('statuses=ON_HOLD')) && fake.seen.some((r) => r.query.includes('updatedAt%5Bgte%5D')), 'both pulls ran: open orders and recent activity');
ok(!live.text.includes(KEY) && !A.log.join('').includes(KEY), 'the key is in neither the response nor the server log');

const H3 = { ...J, Host: 'localhost:3411' };
ok(live.json.sites.length > 5 && live.json.hiring && live.json.hiring.fte === 10, 'a pull also returns the site list and a hiring reading');
const oneSite = await call(3411, 'POST', '/api/view', { body: { site: live.json.sites[0] }, headers: H3 });
ok(oneSite.status === 200 && oneSite.json.site === live.json.sites[0] && oneSite.json.report.headline.created < live.json.report.headline.created && oneSite.json.hiring === null, 'a site report covers that site only, with no team-wide hiring signal', oneSite.text.slice(0, 160));
ok((await call(3411, 'POST', '/api/view', { body: { site: 'Not a real site' }, headers: H3 })).status === 400, 'an unknown site is refused');
ok((await call(3411, 'POST', '/api/hiring', { body: {}, headers: H3 })).status === 400, 'the hiring dials are refused while one site is shown');
const back = await call(3411, 'POST', '/api/view', { body: { site: '' }, headers: H3 });
const dialled = await call(3411, 'POST', '/api/hiring', { body: { fte: 4, perFte: 20, growthPct: 30, newSites: 2, months: 12, dept: 'All' }, headers: H3 });
ok(back.status === 200 && dialled.status === 200 && dialled.json.hiring.fte === 4 && dialled.json.hiring.perFte === 20 && dialled.json.hiring.forecast.length === 12, 'the dials change the forecast without another pull', dialled.text.slice(0, 160));
await call(3411, 'POST', '/api/view', { body: { site: live.json.sites[0] }, headers: H3 });
const returned = await call(3411, 'POST', '/api/view', { body: { site: '' }, headers: H3 });
ok(returned.json.hiring.fte === 4 && returned.json.hiring.perFte === 20 && returned.json.hiring.forecast.length === 12 && returned.json.hiring.newSites === 2, 'looking at one site and coming back keeps the levels you set');
const blank = await call(3411, 'POST', '/api/hiring', { body: { fte: '', perFte: '', growthPct: '' }, headers: H3 });
ok(blank.status === 200 && blank.json.hiring.fte === 10 && blank.json.hiring.perFteSource !== 'set by you', 'blank dials fall back to the history');
ok(fake.seen.length > 0 && !A.log.join('').includes(KEY), 'still no key in the log');

const kinds = back.json.workload.rows.map((r) => r.name);
ok(kinds.length > 1 && back.json.workload.rows.every((r) => r.source === 'logged in MaintainX') && back.json.workload.measuredShare === 1, 'this test data has logged time, so it is used by itself');
const saved = await call(3411, 'POST', '/api/assumptions', { body: { hours: Object.fromEntries(kinds.map((k) => [k, { hours: 2 }])) }, headers: H3 });
ok(saved.status === 200 && saved.json.workload.rows.every((r) => r.source === 'estimate' && r.hours === 2) && saved.json.workload.technicians !== back.json.workload.technicians, 'typed hours override the log and recalculate without another pull', saved.text.slice(0, 200));
const one_ = await call(3411, 'POST', '/api/assumptions', { body: { hours: { [kinds[0]]: null }, travelPct: 20 }, headers: H3 });
ok(Object.keys(one_.json.assumptions.hours).length === kinds.length - 1 && one_.json.assumptions.travelPct === 20, 'a blank removes one kind of work and leaves the rest');
ok((await call(3411, 'GET', '/api/assumptions', { headers: { Host: 'localhost:3411' } })).json.assumptions.travelPct === 20, 'the values are kept on disk');
ok((await call(3411, 'POST', '/api/assumptions', { body: { travelPct: 1 }, headers: { ...H3, Origin: 'http://evil.example' } })).status === 403, 'another web page cannot change them');

const bad = await call(3411, 'POST', '/api/pull', { body: { ...settings, apiKey: 'WRONGKEY-abcdefghijklmnop-999' }, headers: { ...J, Host: 'localhost:3411' } });
ok(bad.status === 401 && /refused the key/.test(bad.json.error) && !bad.text.includes('WRONGKEY'), 'a wrong key gets a plain 401 message that does not echo the key');
const short = await call(3411, 'POST', '/api/pull', { body: { ...settings, apiKey: 'abc' }, headers: { ...J, Host: 'localhost:3411' } });
ok(short.status === 400, 'an obviously wrong key is refused before any call');
const noKey = await call(3411, 'POST', '/api/pull', { body: settings, headers: { ...J, Host: 'localhost:3411' } });
ok(noKey.status === 400, 'a pull with no key is refused');
const evilHost = await call(3411, 'POST', '/api/pull', { body: settings, headers: { ...J, Host: 'evil.example' } });
ok(evilHost.status === 403, 'a request with another Host header is refused (DNS rebinding)');
const evilOrigin = await call(3411, 'POST', '/api/pull', { body: settings, headers: { ...J, Host: 'localhost:3411', Origin: 'http://evil.example' } });
ok(evilOrigin.status === 403, 'a request from another origin is refused (cross-site)');
const plain = await call(3411, 'POST', '/api/pull', { body: JSON.stringify(settings), headers: { 'Content-Type': 'text/plain', Host: 'localhost:3411' } });
ok(plain.status === 415, 'a non-JSON content type is refused');
const badWin = await call(3411, 'POST', '/api/pull', { body: { ...settings, apiKey: KEY, windowDays: 7 }, headers: { ...J, Host: 'localhost:3411' } });
ok(badWin.status === 400, 'an unsupported window is refused');
const sample = await call(3411, 'POST', '/api/sample', { body: settings, headers: { ...J, Host: 'localhost:3411' } });
ok(sample.status === 404, 'there is no sample-data route: live pulls only');
ok(!/sample/i.test(page.text), 'the page offers no sample data');
ok(fake.seen.every((r) => r.query.includes('expand=time_items')), 'time_items is requested as well as times');
const nf = await call(3411, 'GET', '/lib/kpi.mjs', { headers: { Host: 'localhost:3411' } });
ok(nf.status === 404, 'source files are not served');
A.child.kill(); rmSync(ASSUME, { force: true });

console.log('Ceiling on a runaway pull');
const B = await startApp(3412, { MX_TEST_BASE: base, MX_MAX_ORDERS: '300' });
const cap = await call(3412, 'POST', '/api/pull', { body: { ...settings, apiKey: KEY }, headers: { ...J, Host: 'localhost:3412' } });
ok(cap.status === 200 && cap.json.meta.truncated === true && cap.json.meta.notes.some((n) => /Stopped/.test(n)), 'a pull stops at the ceiling and the report says it was cut short');
B.child.kill(); fake.server.close();

console.log(`\n${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);

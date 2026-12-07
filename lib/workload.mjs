// The workload method, which is how facilities teams normally size themselves:
//   technicians = hours of work in a year / hours one technician can really deliver in a year
// Hours per kind of work come from, in order: what was typed in here, else the time logged in MaintainX (5 or more
// finished orders of that kind), else nothing. Nothing is invented: until 90% of orders have hours, no headcount.
import { pacificMonth } from './kpi.mjs';
import { prepare, fullMonths } from './hiring.mjs';
import { clean } from './assumptions.mjs';

const DAY = 864e5;
export const COVERAGE_NEEDED = 0.9;
export const RANGE = 0.25; // hours per order shown 25% lower and higher
const round = (x, p = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** p) / 10 ** p);
const median = (a) => { const v = [...a].sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

export const productiveHours = (a) => Math.max(0, (a.paidHours - a.timeOffHours) * (1 - Math.min(100, a.travelPct + a.otherPct) / 100));

export function workload(rawOrders, opts) {
  const now = new Date(opts.now || Date.now()).getTime();
  const start = now - (opts.windowDays || 365) * DAY;
  const A = clean(opts.assumptions);
  const all = prepare(rawOrders);
  const departments = [...new Set(all.map((w) => w.c.dept))];
  const dept = opts.dept && (opts.dept === 'All' || departments.includes(opts.dept)) ? opts.dept : departments.includes('Maintenance') ? 'Maintenance' : 'All';
  const fte = opts.fte > 0 ? opts.fte : 1;
  const months = fullMonths(start, now).slice(-3);
  const base = { dept, fte, months, assumptions: A };
  if (!months.length) return { ...base, available: false, reason: 'The workload method needs at least one full month. Pull 90 days or more.' };

  const counted = (w) => (dept === 'All' || w.c.dept === dept || (A.includeNoCategory && w.c.dept === 'No category')) && w.status !== 'CANCELED' && w.status !== 'SKIPPED';
  const recent = new Set(months);
  const perType = new Map();
  for (const w of all) if (counted(w) && recent.has(pacificMonth(w.created))) perType.set(w.c.workType, (perType.get(w.c.workType) || 0) + 1);
  const logged = new Map();
  for (const w of all) if (w.status === 'DONE' && w.loggedH > 0) (logged.get(w.c.workType) || logged.set(w.c.workType, []).get(w.c.workType)).push(w.loggedH);

  const rows = [...perType.entries()].map(([name, n]) => {
    const typed = A.hours[name], seen = logged.get(name) || [];
    const fromLog = seen.length >= 5 ? median(seen) : null;
    const hours = typed ? typed.hours : fromLog;
    const source = typed ? (typed.measured ? 'measured' : 'estimate') : fromLog != null ? 'logged in MaintainX' : 'not set';
    const perMonth = n / months.length;
    return { name, perMonth: round(perMonth), exact: perMonth, hours: round(hours, 2), source, loggedHours: round(fromLog, 2), loggedCount: seen.length, hoursPerMonth: hours == null ? null : round(perMonth * hours, 0) };
  }).sort((a, b) => b.exact - a.exact);

  const ordersPerMonth = rows.reduce((s, r) => s + r.exact, 0);
  const covered = rows.filter((r) => r.hours != null).reduce((s, r) => s + r.exact, 0);
  const solid = rows.filter((r) => r.source === 'measured' || r.source === 'logged in MaintainX').reduce((s, r) => s + r.exact, 0);
  const coverage = ordersPerMonth ? covered / ordersPerMonth : 0;
  const orderHoursAll = rows.reduce((s, r) => s + (r.hours == null ? 0 : r.exact * r.hours), 0);
  const inHouse = orderHoursAll * (1 - A.contractorPct / 100);
  const extra = A.pmHoursMonth + A.turnsMonth * A.turnHours + A.onCallHoursMonth;
  const monthly = inHouse + extra;
  const perTech = productiveHours(A) / 12;
  const complete = coverage >= COVERAGE_NEEDED && perTech > 0;
  const techs = (hoursAMonth) => (perTech > 0 ? hoursAMonth / perTech : null);
  const needed = complete ? techs(monthly) : null;

  return {
    ...base, available: true, rows: rows.map(({ exact, ...r }) => r),
    ordersPerMonth: round(ordersPerMonth, 0), coverage: round(coverage, 3), measuredShare: round(ordersPerMonth ? solid / ordersPerMonth : 0, 3), complete,
    orderHours: round(orderHoursAll, 0), contractorHours: round(orderHoursAll - inHouse, 0), extraHours: round(extra, 0), monthlyHours: round(monthly, 0),
    productiveYear: round(productiveHours(A), 0), productiveMonth: round(perTech, 1),
    technicians: round(needed, 1), hires: needed == null ? null : Math.max(0, Math.ceil(needed - 1e-9) - fte),
    low: complete ? round(techs(inHouse * (1 - RANGE) + extra), 1) : null, high: complete ? round(techs(inHouse * (1 + RANGE) + extra), 1) : null,
    atLeast: complete ? null : round(techs(monthly), 1),
    ratios: A.units ? { units: A.units, per50: round(A.units / 50, 1), per100: round(A.units / 100, 1) } : null,
  };
}

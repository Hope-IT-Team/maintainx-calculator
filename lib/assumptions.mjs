// The numbers MaintainX cannot supply: hands-on hours per kind of work, what a technician's year really contains,
// and work that never becomes a work order. They are typed in, kept in one small file on this computer, and used by
// both the dashboard and the command line. No keys and no work order data are ever written here.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const assumptionsFile = (env = process.env) => env.ASSUMPTIONS_FILE || path.join(os.homedir(), 'Documents', 'MaintainX Calculator', 'assumptions.json');

// Starting values: a published school-district staffing study's year (2,080 paid hours less vacation, sick,
// training and holidays; 10% travel and 16% other duties). Change them to your own.
export const DEFAULTS = Object.freeze({
  paidHours: 2080, timeOffHours: 304, travelPct: 10, otherPct: 16,
  pmHoursMonth: 0, turnsMonth: 0, turnHours: 0, onCallHoursMonth: 0, contractorPct: 0,
  units: 0, includeNoCategory: false, hours: {},
});
const LIMITS = { paidHours: [500, 3000], timeOffHours: [0, 1500], travelPct: [0, 80], otherPct: [0, 80], pmHoursMonth: [0, 100000], turnsMonth: [0, 10000], turnHours: [0, 200], onCallHoursMonth: [0, 100000], contractorPct: [0, 100], units: [0, 1000000] };

export function clean(input) {
  const out = { ...DEFAULTS, hours: {} };
  const src = input && typeof input === 'object' ? input : {};
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    const v = Number(src[key]);
    if (src[key] !== '' && src[key] != null && Number.isFinite(v) && v >= lo && v <= hi) out[key] = v;
  }
  out.includeNoCategory = src.includeNoCategory === true;
  for (const [name, entry] of Object.entries(src.hours && typeof src.hours === 'object' ? src.hours : {}).slice(0, 400)) {
    const h = Number(entry && entry.hours);
    if (name.length <= 160 && name !== '__proto__' && Number.isFinite(h) && h >= 0.05 && h <= 80) out.hours[name] = { hours: h, measured: entry.measured === true };
  }
  return out;
}

export async function loadAssumptions(env = process.env) {
  try { return clean(JSON.parse(await readFile(assumptionsFile(env), 'utf8'))); }
  catch (e) {
    if (e && e.code === 'ENOENT') return clean({});
    throw new Error(`The saved assumptions could not be read (${assumptionsFile(env)}). Fix or delete that file.`);
  }
}
export async function saveAssumptions(next, env = process.env) {
  const file = assumptionsFile(env);
  const value = clean(next);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  return value;
}

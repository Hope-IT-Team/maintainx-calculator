#!/usr/bin/env node
// MaintainX Calculator from the command line. This is how a Claude or Codex agent runs it: no browser, no key in
// the chat. The key comes from the Keychain (or MAINTAINX_API_KEY) and is never printed.
import { pullWorkOrders } from './lib/mx-client.mjs';
import { analyze } from './lib/kpi.mjs';
import { hiring } from './lib/hiring.mjs';
import { workload } from './lib/workload.mjs';
import { loadAssumptions, saveAssumptions, assumptionsFile, DEFAULTS } from './lib/assumptions.mjs';
import { drawReport } from './lib/draw.mjs';
import { buildPrintHtml, renderPdf, openOnThisMac } from './lib/pdf.mjs';
import { readKey, keySource, saveKey, removeKey } from './lib/key.mjs';

const USAGE = `MaintainX Calculator

  node cli.mjs key status                 is a key saved?   (never prints it)
  node cli.mjs key set                    save your key      (type it yourself; an agent cannot)
  node cli.mjs key remove                 forget the key
  node cli.mjs check                      does the key work?
  node cli.mjs sites                      list site names
  node cli.mjs report --fte 25            the answers, in text
  node cli.mjs hours list                 hands-on hours saved per kind of work
  node cli.mjs hours set "Maintenance · Plumbing" 2.5 --measured   (leave off --measured for an estimate)
  node cli.mjs hours remove "Maintenance · Plumbing"
  node cli.mjs assume travelPct=12 otherPct=10 units=1200          the technician's year and other work

Report options
  --fte N            maintenance staff doing these work orders (required)
  --days 365         look back 30, 90, 180 or 365 days (default 365)
  --site "name"      one site (part of the name is enough if it matches only one)
  --pdf              also save the PDF report
  --open             open the PDF when saved
  --json             print the figures as JSON (totals only)

Forecast levels (all sites only; leave out to learn them from history)
  --dept Maintenance   whose orders count (Maintenance, IT, Vendor, All)
  --per-person N       orders one person can sustain in a month
  --growth N           demand growth, percent a year
  --new-sites N        sites about to open
  --size typical       size of each new site: small, typical or large
  --ahead 6            months to look ahead: 3, 6 or 12
  --clear 6            months to clear the extra backlog
  --weighted           count harder work (plumbing, electrical, HVAC) as more
`;

const die = (msg, code = 1) => { console.error(msg); process.exit(code); };
const FLAGS = ['pdf', 'open', 'json', 'weighted'];
const VALUES = ['fte', 'days', 'site', 'dept', 'per-person', 'growth', 'new-sites', 'size', 'ahead', 'clear'];
function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--')) die(`Unknown word "${argv[i]}".\n\n${USAGE}`);
    if (FLAGS.includes(name)) out[name] = true;
    else if (VALUES.includes(name)) { if (argv[i + 1] == null) die(`--${name} needs a value.`); out[name] = argv[++i]; }
    else die(`Unknown option ${argv[i]}.\n\n${USAGE}`);
  }
  return out;
}
const number = (v, name, lo, hi) => { if (v == null) return undefined; const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) die(`--${name} must be a number from ${lo} to ${hi}.`); return n; };

function askHidden(prompt) {
  if (!process.stdin.isTTY) return Promise.reject(new Error('Run this yourself in the Terminal app: it needs your keyboard, so an agent cannot do it.'));
  process.stdout.write(prompt);
  const ENTER = [String.fromCharCode(13), String.fromCharCode(10)], STOP = String.fromCharCode(3), RUBOUT = [String.fromCharCode(127), String.fromCharCode(8)];
  return new Promise((resolve, reject) => {
    let value = '';
    const done = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stdout.write('\n'); };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ENTER.includes(ch)) { done(); resolve(value.trim()); return; }
        if (ch === STOP) { done(); reject(new Error('Cancelled.')); return; }
        value = RUBOUT.includes(ch) ? value.slice(0, -1) : value + ch;
      }
    };
    process.stdin.setEncoding('utf8'); process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on('data', onData);
  });
}

async function pull(days, maxOrders) {
  const key = readKey();
  if (!key) die('No MaintainX key is saved on this computer.\nThe person who owns the key runs this in Terminal:  npm run key:set', 2);
  return pullWorkOrders({ key, windowStartIso: new Date(Date.now() - days * 864e5).toISOString(), ...(maxOrders ? { maxOrders } : {}) });
}
const siteOf = (o) => (o.location && o.location.name) || 'No location';

async function report(opts) {
  const days = number(opts.days, 'days', 30, 365) ?? 365;
  if (![30, 90, 180, 365].includes(days)) die('--days must be 30, 90, 180 or 365.');
  const fte = number(opts.fte, 'fte', 1, 500);
  if (fte == null) die('Say how many maintenance staff do these work orders, for example:  --fte 25');
  const settings = { windowDays: days, fte, productivePct: 0.65, targetUtil: 0.85 };
  const now = new Date();
  const pulled = await pull(days);
  let orders = pulled.orders, site = '';
  if (opts.site) {
    const names = [...new Set(orders.map(siteOf))].sort();
    const hits = names.includes(opts.site) ? [opts.site] : names.filter((n) => n.toLowerCase().includes(opts.site.toLowerCase()));
    if (hits.length !== 1) die(hits.length ? `More than one site matches "${opts.site}":\n  ${hits.join('\n  ')}` : `No site matches "${opts.site}". Run:  node cli.mjs sites`);
    site = hits[0]; orders = orders.filter((o) => siteOf(o) === site);
  }
  const r = analyze(orders, { ...settings, now, truncated: pulled.truncated });
  const forecast = site ? null : hiring(orders, {
    now, windowDays: days, fte, dept: opts.dept, weighted: !!opts.weighted,
    perFte: number(opts['per-person'], 'per-person', 0.1, 10000), growthPct: number(opts.growth, 'growth', -90, 500),
    newSites: number(opts['new-sites'], 'new-sites', 0, 200), siteSize: opts.size, months: number(opts.ahead, 'ahead', 3, 12), clearMonths: number(opts.clear, 'clear', 1, 36),
  });
  const work = site ? null : workload(orders, { now, windowDays: days, dept: forecast && forecast.dept, fte, assumptions: await loadAssumptions() });
  const meta = { source: 'live', pulledAt: now.toISOString(), ordersFetched: pulled.orders.length, pages: pulled.pages, truncated: pulled.truncated, notes: pulled.notes, seconds: pulled.seconds };

  let saved = null;
  if (opts.pdf) {
    const { html, errors } = await drawReport({ meta, report: r, hiring: forecast, workload: work, site });
    if (errors.length || !html) die('The report could not be drawn for the PDF.');
    const doc = await buildPrintHtml({ report: r, site, notes: meta.notes, reportHtml: html, aiHtml: '' });
    const slug = site ? `_${site.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}` : '';
    saved = await renderPdf(doc, `MaintainX-report_${r.asOfPacific}${slug}`);
    if (opts.open) openOnThisMac(saved);
  }

  if (opts.json) {
    console.log(JSON.stringify({ meta, site: site || null, asOf: r.asOfPacific, windowDays: r.windowDays, warnings: r.warnings, glance: r.glance, hiring: forecast, workload: work, regression: r.regression.available ? { models: r.regression.models, forecast: r.regression.forecast, weeksUsed: r.regression.weeksUsed } : r.regression, dataChecks: r.checks, pdf: saved }, null, 2));
    return;
  }
  const G = r.glance;
  const pc = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
  const table = (rows) => rows.map((x) => `  ${x.name.padEnd(36).slice(0, 36)} opened ${String(x.opened).padStart(6)}  done ${pc(x.completion).padStart(4)}  open ${String(x.open).padStart(4)}  30+ days ${String(x.over30).padStart(4)}  ${x.verdict}`).join('\n');
  console.log(`\n${site || 'All sites'} · as of ${r.asOfPacific} (Pacific) · last ${days} days · ${meta.ordersFetched} rows read`);
  for (const n of meta.notes) console.log(`NOTE: ${n}`);
  for (const w of r.warnings) console.log(`WARNING: ${w}`);
  console.log('');
  for (const b of G.bottomLine) console.log(`${b.q}: ${b.a}`);
  if (forecast) {
    if (!forecast.available) console.log(`Hiring signal: ${forecast.reason}`);
    else {
      console.log(`Hiring signal: index ${forecast.index}/100 (${forecast.band}); ${forecast.streak} of 3 months at 70+; staff needed about ${forecast.required} against ${forecast.fte} (${forecast.dept} orders).`);
      console.log(`  one person sustains ${forecast.perFte} a month (${forecast.perFteSource}); growth ${forecast.growthPct}% a year`);
      console.log(`  ahead: ${forecast.forecast.map((f) => `m${f.monthsAhead}=${f.staffNeeded}`).join('  ')}`);
    }
  }
  if (work && work.available) {
    console.log(work.complete
      ? `Workload method: ${work.technicians} technicians needed (${work.low} to ${work.high}) against ${work.fte}; ${work.monthlyHours} hours of work a month ÷ ${work.productiveMonth} per technician; ${pc(work.measuredShare)} measured.`
      : `Workload method: no headcount yet. Hours are set for ${pc(work.coverage)} of orders (90% needed); at least ${work.atLeast} technicians so far.`);
    const missing = work.rows.filter((x) => x.hours == null).slice(0, 6);
    if (missing.length) console.log(`  hours still needed for: ${missing.map((x) => `"${x.name}" (${x.perMonth}/month)`).join(', ')}`);
  }
  console.log(`\nDepartments\n${table(G.departments)}`);
  if (G.help.length) console.log(`\nWhere help is needed most\n${table(G.help)}`);
  if (saved) console.log(`\nPDF saved: ${saved}`);
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (!command || command === 'help' || command === '--help') console.log(USAGE);
  else if (command === 'key') {
    const [action] = rest;
    if (action === 'status') { const where = keySource(); console.log(where ? `A MaintainX key is available from ${where}.` : 'No MaintainX key is saved. Run:  npm run key:set'); process.exit(where ? 0 : 2); }
    else if (action === 'set') { saveKey(await askHidden('Paste your MaintainX API key and press Enter (nothing will show): ')); console.log('Saved in the Keychain on this computer.'); }
    else if (action === 'remove') console.log(removeKey() ? 'The saved key was removed.' : 'There was no saved key to remove.');
    else die(USAGE);
  } else if (command === 'check') {
    const p = await pull(30, 200);
    console.log(`The key works: MaintainX answered with ${p.orders.length} order rows.`);
  } else if (command === 'sites') {
    const p = await pull(number(parse(rest).days, 'days', 30, 365) ?? 90);
    const counts = new Map();
    for (const o of new Map(p.orders.map((x) => [x.id, x])).values()) counts.set(siteOf(o), (counts.get(siteOf(o)) || 0) + 1);
    for (const [name, n] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${String(n).padStart(6)}  ${name}`);
  } else if (command === 'report') await report(parse(rest));
  else if (command === 'hours') {
    const [action, name, value, flag] = rest;
    const current = await loadAssumptions();
    if (action === 'list') {
      const entries = Object.entries(current.hours);
      console.log(entries.length ? entries.map(([k, v]) => `${String(v.hours).padStart(6)} h  ${v.measured ? 'measured' : 'estimate'}  ${k}`).join('\n') : 'No hours saved yet. The report lists the kinds of work that need them.');
      console.log(`(file: ${assumptionsFile()})`);
    } else if (action === 'set') {
      const hours = number(value, 'hours', 0.05, 80);
      if (!name || hours == null || (flag && flag !== '--measured')) die('Use:  node cli.mjs hours set "Maintenance · Plumbing" 2.5 [--measured]');
      await saveAssumptions({ ...current, hours: { ...current.hours, [name]: { hours, measured: flag === '--measured' } } });
      console.log(`Saved: ${name} = ${hours} h (${flag === '--measured' ? 'measured' : 'estimate'}). The name must match the report exactly.`);
    } else if (action === 'remove') {
      if (!current.hours[name]) die(`No saved hours for "${name}".`);
      const next = { ...current.hours }; delete next[name];
      await saveAssumptions({ ...current, hours: next });
      console.log(`Removed: ${name}`);
    } else die(USAGE);
  } else if (command === 'assume') {
    const current = await loadAssumptions();
    const next = { ...current };
    for (const pair of rest) {
      const [key, value] = pair.split('=');
      if (!(key in DEFAULTS) || key === 'hours' || value == null) die(`Unknown setting "${pair}". Settings: ${Object.keys(DEFAULTS).filter((k) => k !== 'hours').join(', ')}`);
      next[key] = key === 'includeNoCategory' ? value === 'true' : Number(value);
    }
    const saved = await saveAssumptions(next);
    const bad = rest.map((p) => p.split('=')).filter(([k, v]) => k !== 'includeNoCategory' && saved[k] !== Number(v));
    if (bad.length) die(`Out of range, not saved: ${bad.map((b) => b.join('=')).join(', ')}`);
    console.log(Object.entries(saved).filter(([k]) => k !== 'hours').map(([k, v]) => `${k}=${v}`).join('  '));
  }
  else die(`Unknown command "${command}".\n\n${USAGE}`);
} catch (e) {
  die(e && e.message ? e.message : 'Something went wrong.');
}

// MaintainX Calculator: the local server. No dependencies; Node 18+.
// Why it exists: a browser page cannot call MaintainX itself (MaintainX sends no CORS headers, and the key
// would sit in page code). So the page asks this server, the server makes the GET calls, and only the finished
// figures go back to the page.
//
// Rules:
//  - Listens on 127.0.0.1 only. Nothing on a network can reach it. There is no sign-in, so keep it that way.
//  - A key typed into the page lives in memory for one request. A key saved in the Keychain is read when needed.
//    No key is ever logged or returned. Request bodies are never logged.
//  - Same-origin only (Host and Origin checked, JSON required), so another web page cannot drive this server.
//  - Pulled orders stay in memory, for site views and forecasts, until Clear or until the server stops.
//    Titles, descriptions, names, emails and phone numbers are never requested.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pullWorkOrders, MxError, redact, resolveBase } from './lib/mx-client.mjs';
import { analyze } from './lib/kpi.mjs';
import { buildPrintHtml, renderPdf, openOnThisMac } from './lib/pdf.mjs';
import { hiring } from './lib/hiring.mjs';
import { workload } from './lib/workload.mjs';
import { loadAssumptions, saveAssumptions } from './lib/assumptions.mjs';
import { readKey, keySource } from './lib/key.mjs';
import os from 'node:os';
import { listModels, buildData, buildMessages, fingerprint, approxTokens, worstCaseUsd, checkClaims, restoreSiteNames, runChat, DEFAULT_MODEL, MAX_OUTPUT_TOKENS } from './lib/ai.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3400;
const HOST = '127.0.0.1';
const MAX_BODY = 16 * 1024;
const MAX_EXPORT_BODY = 4 * 1024 * 1024; // the report HTML the page sends for the PDF
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/views.js': ['views.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };
const MAX_ORDERS = Number(process.env.MX_MAX_ORDERS) || 25000;
// The desktop app starts the server in the background; it stops itself after this many idle minutes (0 = never).
const IDLE_MINUTES = Number(process.env.IDLE_MINUTES) || 0;
let lastSeen = Date.now();

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const fail = (res, code, message, extra = {}) => send(res, code, { error: message, ...extra });

function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', reject);
  });
}

function sameOrigin(req) {
  const host = req.headers.host || '';
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`;
}

let last = null;       // { orders, settings, now, truncated, notes, meta, site, viewOrders, report, hiring } from the latest live pull
// Added 2026-12-07 ("sr director needs to pull reports on demand"): the pulled orders stay IN MEMORY so a site view or a
// different forecast can be made without another pull. No titles, names or descriptions are in them. Never written to disk.
const siteOf = (o) => (o.location && o.location.name) || 'No location';
const view = () => ({ meta: last.meta, report: last.report, hiring: last.hiring, workload: last.workload, assumptions: last.assumptions, site: last.site, sites: last.sites, settings: last.settings });
// the workload headcount follows the same department and staff number as the hiring signal, and is team-wide too
function workloadNow() {
  if (last.site) return null;
  return workload(last.orders, { now: last.now, windowDays: last.settings.windowDays, dept: last.hiring && last.hiring.dept, fte: (last.hiring && last.hiring.fte) || last.settings.fte, assumptions: last.assumptions });
}
// section settings from the dashboard: the needs-help rules, which department the trend reads, how far it looks
function sectionPrefs(body, current = {}) {
  const within = (v, lo, hi) => (v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
  const next = { ...current };
  if (body.rules && typeof body.rules === 'object') {
    const rules = {};
    const low = within(body.rules.completionPct, 50, 100), days = within(body.rules.agedDays, 7, 180), share = within(body.rules.agedSharePct, 5, 90), slow = within(body.rules.slowFactor, 1.2, 5);
    if (low != null) rules.lowCompletion = low / 100;
    if (days != null) rules.agedDays = Math.round(days);
    if (share != null) rules.agedShare = share / 100;
    if (slow != null) rules.slowFactor = slow;
    next.rules = rules;
  }
  if (typeof body.trendDept === 'string') next.trendDept = body.trendDept.slice(0, 40);
  if (body.forecastWeeks != null) next.forecastWeeks = Number(body.forecastWeeks);
  return next;
}
function setView(site) {
  const orders = site ? last.orders.filter((o) => siteOf(o) === site) : last.orders;
  last.site = site; last.viewOrders = orders;
  last.report = analyze(orders, { ...last.settings, ...(last.prefs || {}), now: last.now, truncated: last.truncated });
  // the hiring signal is about the whole team, so it is not shown for a single site
  // keep the levels the person set: switching to a site and back must not silently reset the forecast
  last.hiring = site ? null : forecastFor(orders);
  last.workload = workloadNow();
}
function forecastFor(orders) {
  const d = last.dials || {};
  return hiring(orders, { ...d, fte: d.fte ?? last.settings.fte, now: last.now, windowDays: last.settings.windowDays });
}
// Dials from the page. A blank dial means "work it out from the history".
function dials(body) {
  const num = (v, lo, hi) => (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < lo || Number(v) > hi ? undefined : Number(v));
  return { dept: typeof body.dept === 'string' ? body.dept.slice(0, 40) : undefined, weighted: body.weighted === true, fte: num(body.fte, 1, 500), perFte: num(body.perFte, 0.1, 10000),
    growthPct: num(body.growthPct, -90, 500), newSites: num(body.newSites, 0, 200), trigger: num(body.trigger, 40, 100), triggerMonths: num(body.triggerMonths, 1, 6), siteSize: ['small', 'typical', 'large'].includes(body.siteSize) ? body.siteSize : 'typical', months: num(body.months, 1, 12), clearMonths: num(body.clearMonths, 1, 36) };
}
let preview = null;    // { id, messages, data, siteMap, question }
let modelCache = null; // { at, list }
async function models() {
  if (!modelCache || Date.now() - modelCache.at > 600000) modelCache = { at: Date.now(), list: await listModels() };
  return modelCache.list;
}
const cleanKey = (v) => (typeof v === 'string' ? v.trim().replace(/^bearer\s+/i, '') : '');
const badKey = (k) => k.length < 10 || k.length > 4096 || /[\s\u0000-\u001f]/.test(k);

async function ai(url, body, res) {
  if (url.pathname === '/api/clear') { last = null; preview = null; return send(res, 200, { cleared: true }); }
  if (!last) return fail(res, 400, 'Pull a report first, then preview.');
  if (url.pathname === '/api/view') {
    const site = typeof body.site === 'string' ? body.site : last.site;
    if (site && !last.sites.includes(site)) return fail(res, 400, 'That site is not in this pull.');
    last.prefs = sectionPrefs(body, last.prefs);
    setView(site); preview = null;
    return send(res, 200, view());
  }
  if (url.pathname === '/api/hiring') {
    if (last.site) return fail(res, 400, 'The hiring signal is for the whole team. Choose "All sites".');
    last.dials = dials(body);
    last.hiring = forecastFor(last.viewOrders); last.workload = workloadNow(); preview = null;
    return send(res, 200, view());
  }
  const question = String(body.question || '').slice(0, 600);
  if (url.pathname === '/api/ai/preview') {
    const { data, siteMap } = buildData(last.report, { includeSiteNames: body.includeSiteNames === true, hiring: last.hiring, workload: last.workload });
    const messages = buildMessages(data, question);
    preview = { id: fingerprint(messages), messages, data, siteMap, question };
    return send(res, 200, { previewId: preview.id, messages, approxTokens: approxTokens(messages), maxOutputTokens: MAX_OUTPUT_TOKENS });
  }
  // /api/ai/run
  if (!preview || body.previewId !== preview.id) return fail(res, 409, 'The preview is out of date. Press "Preview what will be sent" again.');
  let key = cleanKey(body.orKey);
  if (badKey(key)) return fail(res, 400, 'Paste your whole OpenRouter key, with no spaces.');
  const zdr = body.zdr !== false;
  const cap = Number(body.maxCostUsd);
  if (!(cap > 0 && cap <= 5)) return fail(res, 400, 'The cost limit per run must be between 0.01 and 5 dollars.');
  try {
    const model = (await models()).find((m) => m.id === body.model);
    if (!model) return fail(res, 400, 'Pick a model from the list.');
    if (zdr && !model.zdr) return fail(res, 400, 'That model has no zero-data-retention route. Pick another, or untick the box if you accept retention.');
    const worst = worstCaseUsd(preview.messages, model);
    if (worst > cap) return fail(res, 400, `This run could cost up to $${worst.toFixed(2)}, over your $${cap.toFixed(2)} limit. Pick a cheaper model or raise the limit.`);
    const sent = preview;
    const out = await runChat({ key, model: model.id, messages: sent.messages, zdr });
    const check = checkClaims(out.text, sent.data, sent.question);
    return send(res, 200, { text: restoreSiteNames(out.text, sent.siteMap), model: out.model, costUsd: out.usage && Number.isFinite(out.usage.cost) ? out.usage.cost : null, check });
  } catch (e) {
    const code = e instanceof MxError && e.status === 401 ? 401 : 502;
    return fail(res, code, redact(e && e.message ? e.message : 'The AI request failed.', key));
  } finally { key = ''; }
}

function settings(body) {
  const windowDays = Number(body.windowDays);
  const fte = Number(body.fte);
  const productive = Number(body.productivePct) / 100;
  const target = Number(body.targetUtil) / 100;
  if (![30, 90, 180, 365].includes(windowDays)) return { error: 'Choose a window of 30, 90, 180 or 365 days.' };
  if (!(fte >= 1 && fte <= 500)) return { error: 'Maintenance staff (FTE) must be between 1 and 500.' };
  if (!(productive >= 0.2 && productive <= 0.95)) return { error: 'Productive time must be between 20% and 95%.' };
  if (!(target >= 0.5 && target <= 1)) return { error: 'Target utilization must be between 50% and 100%.' };
  return { windowDays, fte, productivePct: productive, targetUtil: target };
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  lastSeen = Date.now();
  if (url.pathname === '/api/assumptions') {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    if (req.method === 'GET') {
      try { return send(res, 200, { assumptions: await loadAssumptions() }); } catch (e) { return fail(res, 500, e.message); }
    }
    if (req.method !== 'POST') return fail(res, 404, 'Not found.');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return fail(res, 415, 'Send JSON.');
    let body; try { body = await readBody(req, 128 * 1024); } catch (e) { return fail(res, e.code === 413 ? 413 : 400, 'That request could not be read.'); }
    try {
      const current = await loadAssumptions();
      // hours are merged one kind of work at a time; a blank entry removes that one
      const hours = { ...current.hours };
      for (const [name, entry] of Object.entries(body.hours && typeof body.hours === 'object' ? body.hours : {})) {
        if (!entry || entry.hours === '' || entry.hours == null) delete hours[name]; else hours[name] = entry;
      }
      const saved = await saveAssumptions({ ...current, ...body, hours });
      if (last) { last.assumptions = saved; last.workload = workloadNow(); preview = null; return send(res, 200, view()); }
      return send(res, 200, { assumptions: saved });
    } catch (e) { return fail(res, 500, e && e.message ? e.message : 'The assumptions could not be saved.'); }
  }
  if (req.method === 'GET' && url.pathname === '/api/current') {
    // reloading the page should not lose the figures already pulled into memory
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    return send(res, 200, last ? view() : { empty: true });
  }
  if (req.method === 'GET' && url.pathname === '/api/key-status') {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    return send(res, 200, { saved: !!keySource() }); // whether, never what
  }
  if (req.method === 'GET' && FILES[url.pathname]) {
    const [file, type] = FILES[url.pathname];
    return send(res, 200, await readFile(path.join(HERE, 'public', file)), type);
  }
  if (req.method === 'GET' && url.pathname === '/api/ai/models') {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    try { return send(res, 200, { models: await models(), defaultModel: DEFAULT_MODEL }); }
    catch (e) { return fail(res, 502, e instanceof MxError ? e.message : 'Could not load the model list from OpenRouter. Check the internet connection.'); }
  }
  if (req.method === 'POST' && ['/api/clear', '/api/view', '/api/hiring', '/api/ai/preview', '/api/ai/run'].includes(url.pathname)) {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return fail(res, 415, 'Send JSON.');
    let body; try { body = await readBody(req); } catch (e) { return fail(res, e.code === 413 ? 413 : 400, 'That request could not be read.'); }
    return ai(url, body, res);
  }
  if (req.method === 'POST' && url.pathname === '/api/export/pdf') {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return fail(res, 415, 'Send JSON.');
    let body; try { body = await readBody(req, MAX_EXPORT_BODY); } catch (e) { return fail(res, e.code === 413 ? 413 : 400, 'The report was too large or could not be read.'); }
    if (!last) return fail(res, 400, 'There is no report to export. Pull from MaintainX first.');
    if (typeof body.reportHtml !== 'string' || body.reportHtml.length < 200) return fail(res, 400, 'There is no report on the page to export.');
    try {
      const doc = await buildPrintHtml({ report: last.report, site: last.site, notes: last.notes, reportHtml: body.reportHtml, aiHtml: typeof body.aiHtml === 'string' ? body.aiHtml : '' });
      const stamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).replace(':', '');
      const slug = last.site ? `_${last.site.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}` : '';
      const file = await renderPdf(doc, `MaintainX-report_${last.report.asOfPacific}_${stamp}${slug}`);
      return send(res, 200, { saved: file.replace(os.homedir(), '~'), opened: openOnThisMac(file) });
    } catch (e) { return fail(res, 500, `The PDF could not be made: ${e && e.message ? e.message : 'unknown error'}`); }
  }
  if (req.method === 'POST' && url.pathname === '/api/pull') {
    if (!sameOrigin(req)) return fail(res, 403, 'This server only answers its own page.');
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return fail(res, 415, 'Send JSON.');
    let body; try { body = await readBody(req); } catch (e) { return fail(res, e.code === 413 ? 413 : 400, e.code === 413 ? 'That request was too large.' : 'That request could not be read.'); }
    const s = settings(body); if (s.error) return fail(res, 400, s.error);
    const now = new Date();

    let key = typeof body.apiKey === 'string' ? body.apiKey.trim().replace(/^bearer\s+/i, '') : '';
    if (!key) key = readKey() || ''; // the key saved on this computer, if any
    if (!key) return fail(res, 400, 'Paste your MaintainX key, or save one on this computer with "npm run key:set".');
    if (key.length < 10 || key.length > 4096 || /[\s\u0000-\u001f]/.test(key)) return fail(res, 400, 'That does not look like a MaintainX API key. Paste the whole key, with no spaces.');
    const orgId = body.orgId === '' || body.orgId == null ? null : Number(body.orgId);
    if (orgId != null && !(Number.isInteger(orgId) && orgId > 0)) return fail(res, 400, 'Organization ID, if used, must be a whole number.');
    try {
      const pulled = await pullWorkOrders({ key, orgId, windowStartIso: new Date(now.getTime() - s.windowDays * 864e5).toISOString(), maxOrders: MAX_ORDERS });
      key = ''; // drop our reference; nothing else ever held it
      const meta = { source: 'live', pulledAt: now.toISOString(), ordersFetched: pulled.orders.length, pages: pulled.pages, truncated: pulled.truncated, notes: pulled.notes, seconds: pulled.seconds };
      const assumptions = await loadAssumptions();
      last = { assumptions, orders: pulled.orders, settings: s, now, truncated: pulled.truncated, notes: pulled.notes, meta, sites: [...new Set(pulled.orders.map(siteOf))].sort() }; preview = null;
      setView('');
      return send(res, 200, view());
    } catch (e) {
      const msg = redact(e && e.message ? e.message : 'The pull failed.', key);
      key = '';
      const code = e instanceof MxError && (e.status === 401 || e.status === 403) ? 401 : 502;
      return fail(res, code, msg, { code: e instanceof MxError ? e.status : null });
    }
  }
  return fail(res, 404, 'Not found.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => { console.error('error:', e && e.name); if (!res.headersSent) fail(res, 500, 'Something went wrong in the server.'); });
  res.on('finish', () => console.log(`${req.method} ${String(req.url).split('?')[0]} ${res.statusCode}`)); // never the body
});
// A second copy on the same port is the most likely start-up problem; say so in words (seen 2026-12-03).
server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') console.error(`\nMaintainX Calculator is already running on port ${PORT}.\nOpen http://localhost:${PORT} in your browser.\nTo stop the running copy:  lsof -ti tcp:${PORT} | xargs kill\nOr start another one on a different port:  PORT=3401 npm start\n`);
  else console.error(`The server could not start (${e && e.code ? e.code : 'unknown error'}).`);
  process.exit(1);
});
if (IDLE_MINUTES) setInterval(() => { if (Date.now() - lastSeen > IDLE_MINUTES * 60000) { console.log('Idle: stopping.'); process.exit(0); } }, 30000).unref();
server.listen(PORT, HOST, () => console.log(`MaintainX Calculator: http://localhost:${PORT}  (MaintainX base: ${resolveBase()})`));

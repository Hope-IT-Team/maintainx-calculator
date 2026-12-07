// Draws the report without a browser: runs the page's own script (public/app.js) with a minimal stand-in for
// the browser and returns the HTML it produces. Used by the command line (to make PDFs) and by the tests, so
// both show exactly what the page shows.
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function drawReport({ meta, report, hiring = null, site = '' }) {
  const code = await readFile(path.join(HERE, '..', 'public', 'app.js'), 'utf8');
  const els = new Map();
  const el = () => { const h = {}; return { value: '', textContent: '', innerHTML: '', className: '', disabled: false, checked: true, open: false, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener(type, fn) { h[type] = fn; }, scrollIntoView() {}, handlers: h }; };
  const $ = (s) => els.get(s) || els.set(s, el()).get(s);
  const errors = [];
  const context = {
    document: { querySelector: $, querySelectorAll: () => [] },
    navigator: {}, window: {}, console: { log() {}, error: (e) => errors.push(String(e)) },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => (url === '/api/pull' ? { meta, report, hiring, site, sites: [] } : { models: [], defaultModel: '' }) }),
    Number, String, Math, Object, Array, JSON, Set, Map,
  };
  $('#key').value = 'placeholder-key-for-drawing';
  $('#win').value = String(report.windowDays); $('#fte').value = String(report.inputs.fte); $('#prod').value = '65'; $('#util').value = '85';
  vm.runInNewContext(code, context);
  $('#f').handlers.submit({ preventDefault() {} });
  for (let i = 0; i < 100 && !$('#report').innerHTML; i++) await new Promise((r) => setTimeout(r, 10));
  // in a browser the page sets bar widths by script; mirror that for printing
  const html = $('#report').innerHTML.replace(/data-w="([\d.]+)"/g, 'data-w="$1" style="width:$1%"');
  return { html, errors };
}

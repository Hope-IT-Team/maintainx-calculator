// The printable report without a browser: runs the page's own view code (public/views.js) and returns the HTML.
// Used by the command line (for PDFs) and by the tests, so both show exactly what the dashboard shows.
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function loadViews() {
  const context = {};
  vm.runInNewContext(await readFile(path.join(HERE, '..', 'public', 'views.js'), 'utf8'), context);
  return context.MXViews;
}

export async function drawReport({ meta, report, hiring = null, workload = null, site = '', include = {} }) {
  try {
    const views = await loadViews();
    // in the browser the page sets bar widths by script; do the same for print
    const html = views.report({ meta, report, hiring, workload, site }, include).replace(/data-w="([\d.]+)"/g, 'data-w="$1" style="width:$1%"');
    return { html, errors: [] };
  } catch (e) {
    return { html: '', errors: [String(e && e.message ? e.message : e)] };
  }
}

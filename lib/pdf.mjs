// PDF export. The report HTML is wrapped in a print layout (public/print.css) and the Chrome, Edge or Chromium
// already on the computer turns it into a PDF.
//  - The print document can run no script and load nothing (its own content security policy).
//  - The browser runs headless with a fresh, empty profile in a temporary folder, never your own profile.
//  - A file is never overwritten, and nothing is reported saved unless a real PDF is on disk.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, mkdir, access, open as openFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHROMES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];
export const exportDir = () => process.env.EXPORT_DIR || path.join(os.homedir(), 'Documents', 'MaintainX Calculator');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Take out anything that does not belong on paper (or could do anything at all).
export function cleanFragment(html) {
  return String(html || '')
    .replace(/<(script|style|iframe|object|embed|details)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed|link|meta|base|img|input|button|select|textarea)\b[^>]*>/gi, '')
    .replace(/<\/(button|select|textarea)>/gi, '')
    .replace(/<label for="sf">[\s\S]*?<\/label>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

// One block per heading, so a heading never ends up alone at the foot of a page. Long tables may flow.
function sections(html) {
  return html.split(/(?=<h2\b)/).filter((p) => p.trim()).map((p) => {
    const rows = (p.match(/<tr\b/g) || []).length;
    const fresh = /^<h2 class="np"/.test(p) ? ' newpage' : '';
    return `<section class="${rows > 16 ? 'long' : 'keep'}${fresh}">${p}</section>`;
  }).join('\n');
}

export async function buildPrintHtml({ report, site = '', notes = [], reportHtml, aiHtml }) {
  const css = await readFile(path.join(HERE, '..', 'public', 'print.css'), 'utf8');
  const i = report.inputs;
  const line = `Live pull from MaintainX &middot; as of ${esc(report.asOfPacific)} (Pacific) &middot; last ${report.windowDays} days &middot; ${i.fte} maintenance FTE &middot; ${Math.round(i.productivePct * 100)}% productive time &middot; ${Math.round(i.targetUtil * 100)}% target utilization`;
  const body = cleanFragment(reportHtml);
  const ai = cleanFragment(aiHtml);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>MaintainX report ${esc(report.asOfPacific)}</title><style>${css}</style></head><body>
<header><p class="org">Hope the Mission &middot; internal</p><h1>${site ? esc(site) : 'MaintainX work order report'}</h1>${site ? '<p class="meta">Site report</p>' : ''}<p class="meta">${line}</p>
${notes.map((n) => `<p class="meta warn">${esc(n)}</p>`).join('')}</header>
${sections(body)}
${ai.trim() ? `<section class="appendix"><h2>AI commentary</h2><p class="meta">Written by a language model from totals only. A draft to check against the tables above, not a finding.</p><div class="card">${ai}</div></section>` : ''}
</body></html>`;
}

export function findChrome() { return CHROMES.find((p) => p && existsSync(p)) || null; }

async function isPdf(file) {
  try { const h = await openFile(file, 'r'); const b = Buffer.alloc(5); await h.read(b, 0, 5, 0); await h.close(); return b.toString() === '%PDF-'; }
  catch { return false; }
}

async function freeName(dir, stem) {
  for (let n = 1; n < 100; n++) {
    const p = path.join(dir, `${stem}${n === 1 ? '' : `_${n}`}.pdf`);
    try { await access(p); } catch { return p; }
  }
  throw new Error('Too many exports with the same name.');
}

export async function renderPdf(html, stem) {
  const chrome = findChrome();
  if (!chrome) throw new Error('No Chrome, Edge or Chromium was found on this computer to make the PDF.');
  const dir = exportDir();
  await mkdir(dir, { recursive: true });
  const out = await freeName(dir, stem);
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'mxpdf-'));
  try {
    const src = path.join(tmp, 'report.html');
    await writeFile(src, html, { mode: 0o600 });
    // This throwaway Chrome only prints a local file. The last two flags keep it out of the Mac Keychain, so making a
    // PDF cannot stop to ask for Keychain access.
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
      '--use-mock-keychain', '--password-store=basic',
      `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(src).href];
    await new Promise((resolve, reject) => {
      const child = spawn(chrome, args, { stdio: 'ignore' });
      let done = false;
      const finish = (err) => { if (done) return; done = true; clearInterval(poll); clearTimeout(limit); child.kill('SIGKILL'); err ? reject(err) : resolve(); };
      // Chrome sometimes lingers after writing; once a complete PDF stops growing we are done.
      let lastSize = -1;
      const poll = setInterval(async () => {
        try { const s = (await readFile(out)).length; if (s > 1000 && s === lastSize && (await readFile(out)).subarray(-1024).includes('%%EOF')) finish(); lastSize = s; } catch { /* not there yet */ }
      }, 700);
      const limit = setTimeout(() => finish(new Error('Chrome took too long to make the PDF.')), 60000);
      child.on('error', (e) => finish(e));
      child.on('exit', () => finish());
    });
    if (!(await isPdf(out))) throw new Error('Chrome did not produce a PDF.');
    return out;
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  }
}

export function openOnThisMac(file) {
  if (process.env.NO_OPEN || process.platform !== 'darwin') return false;
  spawn('open', [file], { stdio: 'ignore', detached: true }).unref();
  return true;
}

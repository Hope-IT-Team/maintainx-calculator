// Tests for the AI commentary path. Run by "npm test" after run-tests.mjs.
// They run against a FAKE OpenRouter: no real key, no real model, no charge. What they prove: what leaves
// the machine (and what does not), that only the previewed message can be sent, the privacy and cost
// switches, the number checker, and that the key is never logged or returned. They do NOT prove the real
// OpenRouter or any real model behaves the same.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkClaims, restoreSiteNames, resolveOrBase, OFFICIAL_OR_BASE } from '../lib/ai.mjs';
import { cleanFragment } from '../lib/pdf.mjs';
import { sampleOrders } from './sample.mjs';
import { startFake } from './fake-mx.mjs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, failn = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log('  PASS', name); } else { failn++; console.log('  FAIL', name, detail); } };

console.log('Number checker');
const d = { headline: { created: 1713, completed_vs_created_percent: 86.3 }, note: 'open longer than 3 days', months: [{ month: '2026-11', created: 310 }] };
const c1 = checkClaims('1. Created 1,713 orders; 86% completed. 310 in 2026-11. Site 4 is slow after 3 days.', d);
ok(c1.unverified.length === 0 && c1.checked >= 4, 'real figures, rounding, list numbers, months and site codes are accepted', JSON.stringify(c1));
const c2 = checkClaims('You need 7 more staff and the backlog grew 42.5% to 98,765.', d);
ok(['7', '42.5', '98,765'].every((x) => c2.unverified.includes(x)), 'invented figures are flagged', JSON.stringify(c2));
ok(restoreSiteNames('Site 1 and Site 12', { 'Site 1': 'North', 'Site 12': 'South' }) === 'North (Site 1) and South (Site 12)', 'site codes map back to names, longest numbers intact');
ok(resolveOrBase({ OR_TEST_BASE: 'http://evil.example/api/v1' }) === OFFICIAL_OR_BASE, 'a non-local OpenRouter override is ignored');

// ---------- fake OpenRouter ----------
const KEY = 'sk-or-TESTKEY-abcdefghijklmnop';
const seen = [];
const fake = http.createServer((req, res) => {
  let t = ''; req.on('data', (c) => (t += c));
  req.on('end', () => {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: t ? JSON.parse(t) : null });
    if (req.url === '/api/v1/models') return json(200, { data: [{ id: 'anthropic/claude-sonnet-5.5', pricing: { prompt: '0.000002', completion: '0.00001' } }, { id: 'vendor/keeps-data', pricing: { prompt: '0.000001', completion: '0.000002' } }, { id: 'vendor/very-expensive', pricing: { prompt: '0.001', completion: '0.01' } }] });
    if (req.url === '/api/v1/endpoints/zdr') return json(200, { data: [{ model_id: 'anthropic/claude-sonnet-5.5' }, { model_id: 'vendor/very-expensive' }] });
    if (req.url === '/api/v1/chat/completions') {
      if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: { message: 'No auth' } });
      return json(200, { model: 'anthropic/claude-sonnet-5.5', choices: [{ message: { content: 'What stands out: Site 1 carries the most work. You need 98765 more people.' } }], usage: { cost: 0.0123 } });
    }
    json(404, {});
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));

const MXKEY = 'TESTKEY-abcdefghijklmnop-0123456789';
const mx = await startFake({ orders: sampleOrders({ now: new Date() }), token: MXKEY });
const outDir = await mkdtemp(path.join(os.tmpdir(), 'mxexp-'));
const PORT = 3413, log = [];
const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, MAINTAINX_API_KEY: '', MXC_KEYCHAIN: '/nonexistent/test.keychain', ASSUMPTIONS_FILE: path.join(os.tmpdir(), `mx-assume-ai-${process.pid}.json`), PORT: String(PORT), OR_TEST_BASE: `http://127.0.0.1:${fake.address().port}/api/v1`, MX_TEST_BASE: `http://127.0.0.1:${mx.port}/v1`, EXPORT_DIR: outDir, NO_OPEN: '1' } });
await new Promise((resolve, reject) => { child.stdout.on('data', (x) => { log.push(String(x)); if (String(x).includes('MaintainX Calculator: http')) resolve(); }); child.stderr.on('data', (x) => log.push(String(x))); setTimeout(() => reject(new Error('server did not start')), 8000); });

function call(method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: urlPath, headers: { Host: `localhost:${PORT}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, text: t, json: j }); });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}

console.log('AI route against a fake OpenRouter');
const ml = await call('GET', '/api/ai/models');
ok(ml.status === 200 && ml.json.models.find((m) => m.id === 'anthropic/claude-sonnet-5.5').zdr === true && ml.json.models.find((m) => m.id === 'vendor/keeps-data').zdr === false, 'model list marks which models have zero-retention routes');
const early = await call('POST', '/api/ai/preview', {});
ok(early.status === 400 && /Pull a report first/.test(early.json.error), 'nothing can be previewed before there is a report');
ok((await call('POST', '/api/export/pdf', { reportHtml: 'x'.repeat(300) })).status === 400, 'no PDF can be made before there is a report');
await call('POST', '/api/pull', { apiKey: MXKEY, windowDays: 180, fte: 10, productivePct: 65, targetUtil: 85 });
const pv = await call('POST', '/api/ai/preview', { includeSiteNames: false, question: 'Where is the strain?' });
const sentText = pv.json.messages.map((m) => m.content).join('\n');
ok(pv.status === 200 && pv.json.previewId, 'a preview is built from the server copy of the report');
ok(!sentText.includes('Sample Site') && sentText.includes('"Site 1"'), 'site names are replaced with codes by default');
ok(!/oldestOpen|Sample work order|"cost"|rowTotal|laborCost/i.test(sentText), 'no order list, titles or costs are in the message');
ok(!/hope|mission|htm/i.test(sentText), 'no organisation name is in the message');
ok(sentText.includes('"data_warnings"'), 'data warnings travel with the figures to the model');
const named = await call('POST', '/api/ai/preview', { includeSiteNames: true });
ok(named.json.messages[1].content.includes('Sample Site'), 'real site names go only when asked');
const stale = await call('POST', '/api/ai/run', { previewId: pv.json.previewId, orKey: KEY, model: 'anthropic/claude-sonnet-5.5', zdr: true, maxCostUsd: 0.25 });
ok(stale.status === 409, 'an out-of-date preview cannot be sent');
const fresh = await call('POST', '/api/ai/preview', { includeSiteNames: false });
const run = (over) => call('POST', '/api/ai/run', { previewId: fresh.json.previewId, orKey: KEY, model: 'anthropic/claude-sonnet-5.5', zdr: true, maxCostUsd: 0.25, ...over });
ok((await run({ previewId: 'made-up' })).status === 409, 'a made-up preview id is refused');
const noZdr = await run({ model: 'vendor/keeps-data' });
ok(noZdr.status === 400 && /zero-data-retention/.test(noZdr.json.error), 'a model without a zero-retention route is refused while the box is ticked');
const dear = await run({ model: 'vendor/very-expensive' });
ok(dear.status === 400 && /limit/.test(dear.json.error), 'a run that could exceed the cost limit is refused');
ok(!seen.some((r) => r.url === '/api/v1/chat/completions'), 'none of those refusals sent anything to the model');
const good = await run({});
const sent = seen.find((r) => r.url === '/api/v1/chat/completions');
ok(good.status === 200 && sent, 'a valid run is sent', good.text.slice(0, 200));
ok(JSON.stringify(sent.body.messages) === JSON.stringify(fresh.json.messages), 'exactly the previewed message is what was sent');
ok(sent.body.provider.data_collection === 'deny' && sent.body.provider.zdr === true, 'the request asks for no data collection and zero retention');
ok(!sent.headers['http-referer'] && !sent.headers['x-title'], 'no referrer or app name header is sent');
ok(good.json.check.unverified.includes('98765'), 'the invented number in the reply is flagged');
ok(/Sample Site .+ \(Site 1\)/.test(good.json.text), 'site codes are turned back into names on this computer');
ok(good.json.costUsd === 0.0123, 'the cost of the run is reported');
const wrong = await run({ orKey: 'sk-or-WRONGKEY-abcdefghijklmnop' });
ok(wrong.status === 401 && !wrong.text.includes('WRONGKEY'), 'a wrong key gets a plain message that does not echo it');
ok(![ml, pv, good].some((r) => r.text.includes(KEY)) && !log.join('').includes(KEY), 'the key is in neither a response nor the server log');
const cross = await call('POST', '/api/ai/run', { previewId: fresh.json.previewId, orKey: KEY }, { Origin: 'http://evil.example' });
ok(cross.status === 403, 'another web page cannot trigger a send');
const dirty = '<h2>Report</h2><div class="card" onclick="x()"><script>alert(1)</script><img src="http://evil.example/a">' + '<p>Open now 258</p>'.repeat(10) + '</div><details><summary>x</summary>y</details>';
const cleaned = cleanFragment(dirty);
ok(!/script|onclick|<img|details/i.test(cleaned) && cleaned.includes('Open now 258'), 'script, handlers, remote images and collapsed boxes are taken out before printing');
const pdf = await call('POST', '/api/export/pdf', { reportHtml: dirty, aiHtml: '<div class="answer"><p>Draft.</p></div>' });
const files = await readdir(outDir);
ok(pdf.status === 200 && files.length === 1 && (await readFile(path.join(outDir, files[0]))).subarray(0, 5).toString() === '%PDF-', 'Export PDF writes a real PDF file', pdf.text.slice(0, 200));
const pdf2 = await call('POST', '/api/export/pdf', { reportHtml: dirty });
ok(pdf2.status === 200 && (await readdir(outDir)).length === 2, 'a second export does not overwrite the first');
ok((await call('POST', '/api/export/pdf', { reportHtml: dirty }, { Origin: 'http://evil.example' })).status === 403, 'another web page cannot trigger an export');
await call('POST', '/api/clear', {});
ok((await call('POST', '/api/ai/preview', {})).status === 400, 'Clear drops the report from the server');

child.kill(); fake.close(); mx.server.close(); await rm(outDir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);

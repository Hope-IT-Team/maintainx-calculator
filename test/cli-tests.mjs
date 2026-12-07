// Tests for the command line and key storage. They use a FAKE MaintainX and, on a Mac, a TEMPORARY keychain that
// is deleted afterwards. Your own Keychain entries are never read or changed.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { saveKey, readKey, removeKey, keySource } from '../lib/key.mjs';
import { liveShapedOrders } from './sample.mjs';
import { startFake } from './fake-mx.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, failn = 0;
const ok = (cond, name, detail = '') => { if (cond) { pass++; console.log('  PASS', name); } else { failn++; console.log('  FAIL', name, detail); } };
const tmp = await mkdtemp(path.join(os.tmpdir(), 'mxcli-'));
const KEY = 'eyJTESTKEY.' + 'a1B2-_'.repeat(200) + '.sig'; // long, like a real token

if (process.platform === 'darwin') {
  console.log('Key storage (temporary keychain)');
  const kc = path.join(tmp, 'test.keychain-db');
  spawnSync('/usr/bin/security', ['create-keychain', '-p', 'test-only', kc]);
  spawnSync('/usr/bin/security', ['unlock-keychain', '-p', 'test-only', kc]);
  const env = { MXC_KEYCHAIN: kc };
  try {
    ok(readKey(env) === null && keySource(env) === null, 'nothing is saved to begin with');
    saveKey(`Bearer ${KEY}`, env);
    ok(readKey(env) === KEY, `a ${KEY.length}-character key is saved and read back whole`);
    ok(keySource(env) === 'the Keychain on this computer', 'status says where it is, not what it is');
    saveKey(KEY + 'x', env);
    ok(readKey(env) === KEY + 'x', 'saving again replaces it');
    let refused = false; try { saveKey('has spaces and "quotes"', env); } catch { refused = true; }
    ok(refused && readKey(env) === KEY + 'x', 'something that is not a key is refused and changes nothing');
    ok(removeKey(env) && readKey(env) === null, 'remove forgets it');
  } finally { spawnSync('/usr/bin/security', ['delete-keychain', kc]); }
}

console.log('Command line against a fake MaintainX');
const mx = await startFake({ orders: liveShapedOrders({ now: new Date() }), token: KEY });
const base = { ...process.env, MX_TEST_BASE: `http://127.0.0.1:${mx.port}/v1`, MAINTAINX_API_KEY: KEY, MXC_KEYCHAIN: '/nonexistent/test.keychain', EXPORT_DIR: path.join(tmp, 'out'), ASSUMPTIONS_FILE: path.join(tmp, 'assumptions.json'), NO_OPEN: '1' };
const cli = (args, env = {}) => new Promise((resolve) => {
  const c = spawn(process.execPath, ['cli.mjs', ...args], { cwd: ROOT, env: { ...base, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (err += d));
  c.on('close', (code) => resolve({ code, out, err, all: out + err }));
});

const help = await cli(['help']);
ok(help.code === 0 && /report --fte/.test(help.out), 'help lists the commands');
const none = await cli(['report', '--fte', '25'], { MAINTAINX_API_KEY: '' });
ok(none.code === 2 && /npm run key:set/.test(none.err), 'with no key it says how to save one, and stops');
const noTty = await cli(['key', 'set']);
ok(noTty.code === 1 && /an agent cannot do it/.test(noTty.err), 'saving a key needs a person at a keyboard');
ok((await cli(['key', 'status'])).out.includes('available'), 'key status answers without printing it');
const noFte = await cli(['report']);
ok(noFte.code === 1 && /--fte/.test(noFte.err), 'a report without a staff number is refused');
const check = await cli(['check']);
ok(check.code === 0 && /The key works/.test(check.out), 'check confirms the key');
const sites = await cli(['sites']);
ok(sites.code === 0 && sites.out.split('\n').filter(Boolean).length > 10, 'sites are listed');
const text = await cli(['report', '--fte', '25', '--pdf']);
ok(text.code === 0 && /Completion rate:/.test(text.out) && /Hiring signal: index/.test(text.out) && /Departments/.test(text.out), 'the text report answers the questions', text.all.slice(0, 300));
const files = await readdir(path.join(tmp, 'out'));
ok(files.length === 1 && (await readFile(path.join(tmp, 'out', files[0]))).subarray(0, 5).toString() === '%PDF-', 'and --pdf writes a real PDF');
const json = await cli(['report', '--fte', '25', '--json', '--new-sites', '3', '--ahead', '12', '--per-person', '20']);
const J = JSON.parse(json.out);
ok(J.hiring.forecast.length === 12 && J.hiring.perFte === 20 && J.hiring.newSites === 3 && J.glance.bottomLine.length === 4, '--json carries the figures and the levels used');
const one = await cli(['report', '--fte', '25', '--site', 'Sample Site 03']);
ok(one.code === 0 && /Sample Site 03/.test(one.out) && !/Hiring signal: index/.test(one.out), 'a site report has no team-wide hiring signal');
const many = await cli(['report', '--fte', '25', '--site', 'Sample Site']);
ok(many.code === 1 && /More than one site matches/.test(many.err), 'an ambiguous site name lists the matches');
const bad = await cli(['report', '--fte', '25', '--colour', 'blue']);
ok(bad.code === 1 && /Unknown option/.test(bad.err), 'an unknown option is refused, not ignored');
const wrong = await cli(['check'], { MAINTAINX_API_KEY: 'eyJWRONG-abcdefghijklmnop' });
ok(wrong.code === 1 && /refused the key/.test(wrong.err) && !wrong.all.includes('eyJWRONG'), 'a wrong key is reported without echoing it');
ok(/Workload method: no headcount yet/.test(text.out) && /hours still needed for/.test(text.out), 'with no hours saved it says so and names the kinds of work that need them');
ok((await cli(['hours', 'list'])).out.includes('No hours saved yet'), 'hours list starts empty');
ok((await cli(['hours', 'set', 'Maintenance · Cosmetic', '1.5'])).code === 0 && (await cli(['hours', 'set', 'Maintenance · Plumbing', '2.5', '--measured'])).code === 0, 'hours can be set');
const listed = await cli(['hours', 'list']);
ok(/2.5 h\s+measured\s+Maintenance · Plumbing/.test(listed.out) && /1.5 h\s+estimate\s+Maintenance · Cosmetic/.test(listed.out), 'and are listed with measured or estimate', listed.out);
for (const name of JSON.parse(json.out).workload.rows.map((r) => r.name)) await cli(['hours', 'set', name, '2']);
const full = await cli(['report', '--fte', '25']);
ok(/Workload method: [0-9.]+ technicians needed/.test(full.out), 'with every kind of work covered a headcount appears', full.out.slice(0, 600));
ok((await cli(['assume', 'travelPct=20', 'units=1200'])).out.includes('travelPct=20'), 'the technician year can be changed');
ok((await cli(['assume', 'travelPct=500'])).code === 1 && (await cli(['assume', 'colour=blue'])).code === 1, 'out-of-range and unknown settings are refused');
ok((await cli(['hours', 'remove', 'Maintenance · Plumbing'])).code === 0 && !(await cli(['hours', 'list'])).out.includes('Plumbing\n'), 'hours can be removed');
ok(![help, text, json, one, check, sites].some((r) => r.all.includes(KEY)), 'the key appears in no output');
ok(mx.seen.every((r) => r.method === 'GET'), 'only GET requests reached MaintainX');

mx.server.close(); await rm(tmp, { recursive: true, force: true });
console.log(`\n${pass} passed, ${failn} failed`);
process.exit(failn ? 1 : 0);

// Where the MaintainX key lives, so the calculator can be run on demand (by a person or by an AI agent) without
// anyone pasting the key into a chat. On a Mac it is kept in the Keychain; elsewhere the environment variable
// MAINTAINX_API_KEY is used.
//  - Saving feeds the key to `security -i` on standard input, so it never appears in the process list.
//  - Nothing here prints the key, and no command in this repo does either.
//  - MXC_KEYCHAIN points at a different keychain file (the tests use a temporary one).
import { spawnSync } from 'node:child_process';

const SERVICE = 'maintainx-calculator';
const ACCOUNT = 'maintainx-api-key';
const SAFE = /^[A-Za-z0-9._~+/=-]{10,4000}$/; // what an API key can contain; no spaces or quotes
const keychain = (env) => (env.MXC_KEYCHAIN ? [env.MXC_KEYCHAIN] : []);
export const hasKeychain = () => process.platform === 'darwin';

function stored(env) {
  if (!hasKeychain()) return null;
  const r = spawnSync('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w', ...keychain(env)], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() || null : null;
}

export function readKey(env = process.env) {
  return (env.MAINTAINX_API_KEY || '').trim() || stored(env);
}
export function keySource(env = process.env) {
  if ((env.MAINTAINX_API_KEY || '').trim()) return 'the MAINTAINX_API_KEY environment variable';
  return stored(env) ? 'the Keychain on this computer' : null;
}
export function saveKey(key, env = process.env) {
  const k = String(key || '').trim().replace(/^bearer\s+/i, '');
  if (!SAFE.test(k)) throw new Error('That does not look like a MaintainX API key. Copy the whole key, with no spaces.');
  if (!hasKeychain()) throw new Error('This computer has no Mac Keychain. Set the MAINTAINX_API_KEY environment variable instead.');
  const target = keychain(env).map((p) => `"${p}"`).join(' ');
  spawnSync('/usr/bin/security', ['-i'], { input: `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w "${k}" ${target}\n`, encoding: 'utf8' });
  if (stored(env) !== k) throw new Error('The key could not be saved to the Keychain.'); // check by reading it back
}
export function removeKey(env = process.env) {
  if (!hasKeychain()) return false;
  return spawnSync('/usr/bin/security', ['delete-generic-password', '-s', SERVICE, '-a', ACCOUNT, ...keychain(env)], { encoding: 'utf8' }).status === 0;
}

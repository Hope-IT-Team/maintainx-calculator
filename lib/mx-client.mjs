// The MaintainX reader. GET only; nothing is ever written to MaintainX. Written from the official OpenAPI file
// (api.getmaintainx.com/v1/openapi.json).
//  - The key is a function argument. It is never logged, stored, or put in an error message.
//  - The address is fixed to MaintainX. The only override is for tests, and only to a 127.0.0.1 address.
//  - Two pulls, merged by id by the caller: everything updated in the window, and every order open right now
//    however old. One pull alone would hide old open orders and understate the backlog.
//  - A 429 is waited out. A ceiling on orders and time stops a runaway pull, and the report says so.

export const OFFICIAL_BASE = 'https://api.getmaintainx.com/v1';

export class MxError extends Error {
  constructor(message, status = null) { super(message); this.name = 'MxError'; this.status = status; }
}

export const redact = (text, key) => {
  let s = String(text ?? '');
  if (key) s = s.split(key).join('[key]');
  return s.replace(/bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'bearer [key]');
};

export function resolveBase(env = process.env) {
  const o = env.MX_TEST_BASE;
  if (o && /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(o)) return o; // tests only; anything else is ignored
  return OFFICIAL_BASE;
}

// time_items added 2026-12-07: the first live pull showed no logged time, and the spec does not say which array
// carries it, so all three are requested and the first one with TIME entries is used.
const EXPAND = ['times', 'time_items', 'expenditures', 'categories', 'location', 'estimated_time'];
const sleepDefault = (msec) => new Promise((r) => setTimeout(r, msec));

export async function pullWorkOrders({ key, orgId, windowStartIso, maxOrders = 25000, deadlineMs = 300000, base = resolveBase(), fetchImpl = fetch, sleep = sleepDefault, now = () => Date.now() }) {
  const t0 = now();
  const notes = []; let pages = 0, truncated = false, rateLimited = 0;
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  if (orgId) headers['x-organization-id'] = String(orgId);

  async function getJson(url) {
    for (let attempt = 0; attempt < 5; attempt++) {
      let res;
      try { res = await fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(30000) }); }
      catch (e) { throw new MxError(redact(`Could not reach MaintainX (${e && e.name === 'TimeoutError' ? 'timed out' : 'network error'}). Check this computer's internet connection and try again.`, key)); }
      if (res.status === 429) {
        rateLimited++;
        const ra = Number(res.headers.get('retry-after'));
        await sleep(Math.min(60, Number.isFinite(ra) && ra > 0 ? ra : 10) * 1000);
        continue;
      }
      if (res.status === 401 || res.status === 403) throw new MxError(`MaintainX refused the key (${res.status}). Check it was copied whole, that it belongs to a user with API access, and that the MaintainX plan includes the API.`, res.status);
      if (!res.ok) {
        let detail = '';
        try { const j = await res.json(); detail = j && (j.error || j.message) ? `: ${String(j.error || j.message).slice(0, 160)}` : ''; } catch { /* not JSON */ }
        throw new MxError(redact(`MaintainX answered ${res.status}${detail}`, key), res.status);
      }
      try { return await res.json(); } catch { throw new MxError('MaintainX answered with something that was not JSON.'); }
    }
    throw new MxError('MaintainX kept answering "too many requests" (429). Wait a few minutes and run the pull again.', 429);
  }

  async function pass(label, extra) {
    const out = []; let cursor = null;
    for (;;) {
      if (now() - t0 > deadlineMs) { truncated = true; notes.push(`Stopped ${label} after ${Math.round(deadlineMs / 1000)} seconds; the report is built from what had arrived.`); break; }
      const p = new URLSearchParams();
      p.set('limit', '200');
      for (const e of EXPAND) p.append('expand', e);
      for (const [k, v] of extra) p.append(k, v);
      if (cursor) p.set('cursor', cursor);
      const body = await getJson(`${base}/workorders?${p.toString()}`);
      pages++;
      const list = Array.isArray(body && body.workOrders) ? body.workOrders : [];
      out.push(...list);
      cursor = body && body.nextCursor ? body.nextCursor : null;
      if (out.length >= maxOrders) { if (cursor) { truncated = true; notes.push(`Stopped ${label} at ${maxOrders} orders. There are more in MaintainX; the report covers the first ${maxOrders}.`); } break; }
      if (!cursor) break;
      await sleep(120); // gentle pacing; there is no published global rate limit
    }
    return out;
  }

  const touched = await pass('the recent-activity pull', [['updatedAt[gte]', windowStartIso]]);
  const open = await pass('the open-orders pull', [['statuses', 'OPEN'], ['statuses', 'IN_PROGRESS'], ['statuses', 'ON_HOLD']]);
  if (rateLimited) notes.push(`MaintainX asked us to slow down ${rateLimited} time(s); the pull waited and continued.`);
  return { orders: touched.concat(open), pages, truncated, notes, seconds: Math.round((now() - t0) / 100) / 10 };
}

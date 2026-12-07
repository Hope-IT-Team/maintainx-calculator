// A stand-in for MaintainX, for tests only. It speaks the small part of the real API the calculator uses
// (GET /v1/workorders with cursor paging, updatedAt[gte], statuses, bearer auth, 429 + Retry-After).
// It records every request so a test can prove only GET is ever sent and always sends the key.
import http from 'node:http';

export function startFake({ orders, token, rateLimitOnRequest = 0 }) {
  const seen = [];
  let count = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push({ method: req.method, path: url.pathname, auth: req.headers.authorization || '', org: req.headers['x-organization-id'] || null, query: url.search });
    const json = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (req.method !== 'GET') return json(405, { error: 'method not allowed' });
    if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: 'unauthorized' });
    if (url.pathname !== '/v1/workorders') return json(404, { error: 'not found' });
    count++;
    if (rateLimitOnRequest && count === rateLimitOnRequest) return json(429, { error: 'Too many requests' }, { 'Retry-After': '1' });
    const q = url.searchParams;
    let list = orders;
    const since = q.get('updatedAt[gte]'); if (since) list = list.filter((o) => o.updatedAt >= since);
    const statuses = q.getAll('statuses'); if (statuses.length) list = list.filter((o) => statuses.includes(o.status));
    const limit = Math.min(200, Number(q.get('limit')) || 100);
    const start = Number(q.get('cursor')) || 0;
    const page = list.slice(start, start + limit);
    const next = start + limit < list.length ? String(start + limit) : null;
    json(200, { workOrders: page, nextCursor: next, nextPageUrl: null });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen })));
}

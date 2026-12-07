// TEST DATA ONLY: invented work orders in MaintainX's shape, served by the fake MaintainX in the tests.
// The calculator shows live data only; nothing outside test/ may import this file.

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const CATS = [['Plumbing', 2.5, 0.20], ['HVAC', 3.5, 0.10], ['Electrical', 2.0, 0.12], ['General maintenance', 1.5, 0.22], ['Doors and locks', 1.5, 0.10], ['Painting and drywall', 3.0, 0.07], ['Minor repairs', 0.75, 0.14], ['Appliances', 2.5, 0.05]];
const SITES = ['Sample Site A', 'Sample Site B', 'Sample Site C', 'Sample Site D', 'Sample Site E', 'Sample Site F', 'Sample Site G', 'Sample Site H', 'Sample Site I', 'Sample Site J', 'Sample Site K', 'Sample Site L'];

export function sampleOrders({ now = new Date(), days = 270, seed = 7 } = {}) {
  const r = rng(seed); const DAY = 864e5; const nowMs = now.getTime(); const out = [];
  const pick = (table) => { let x = r(), acc = 0; for (const row of table) { acc += row[2]; if (x <= acc) return row; } return table[table.length - 1]; };
  let id = 1000;
  for (let d = days; d >= 0; d--) {
    const day = new Date(nowMs - d * DAY); const dow = day.getUTCDay();
    const growth = 1 + 0.45 * ((days - d) / days);               // demand climbs about 45% over the span
    const n = Math.round((dow === 0 || dow === 6 ? 3 : 9) * growth + (r() - 0.5) * 3);
    for (let i = 0; i < n; i++) {
      const cat = pick(CATS); const created = nowMs - d * DAY - Math.floor(r() * DAY);
      if (created > nowMs) continue;
      const pr = r(); const priority = pr < 0.08 ? 'HIGH' : pr < 0.38 ? 'MEDIUM' : pr < 0.8 ? 'LOW' : 'NONE';
      const type = r() < 0.22 ? 'PREVENTIVE' : 'REACTIVE';
      const base = priority === 'HIGH' ? 1.2 : priority === 'MEDIUM' ? 4 : 9;
      const delay = base * (0.4 + r() * 1.8) * (1 + 0.5 * ((days - d) / days)); // slower as volume rises
      const fate = r(); let status = 'DONE', completedAt = null;
      if (fate < 0.07) status = 'ON_HOLD'; else if (fate < 0.12) status = 'CANCELED';
      else if (created + delay * DAY > nowMs) status = r() < 0.4 ? 'IN_PROGRESS' : 'OPEN';
      else completedAt = new Date(created + delay * DAY).toISOString();
      if (status === 'DONE' && !completedAt) completedAt = new Date(Math.min(nowMs, created + delay * DAY)).toISOString();
      const hrs = cat[1] * (0.6 + r() * 0.9);
      const o = {
        id: id, sequentialId: id, title: `Sample work order ${id}`, status, priority, type,
        createdAt: new Date(created).toISOString(), updatedAt: new Date(Math.min(nowMs, created + 3600e3)).toISOString(),
        completedAt: status === 'DONE' ? completedAt : null,
        dueDate: type === 'PREVENTIVE' || priority === 'HIGH' ? new Date(created + (priority === 'HIGH' ? 2 : 10) * DAY).toISOString() : null,
        categories: [cat[0]], location: { id: 1 + Math.floor(r() * SITES.length), name: '' },
        times: [], expenditures: [],
      };
      o.location.name = SITES[o.location.id - 1];
      if (status === 'DONE' && r() < 0.5) { o.times = [{ type: 'TIME', durationTotal: Math.round(hrs * 3600), rowTotal: Math.round(hrs * 3200), userId: 1 + Math.floor(r() * 9), quantity: hrs }]; }
      if (r() < 0.3) o.estimatedTime = Math.round(cat[1] * 3600);
      if (status === 'DONE' && r() < 0.15) o.expenditures = [{ type: 'PART', rowTotal: Math.round(2000 + r() * 18000), quantity: 1 }];
      out.push(o); id++;
    }
  }
  return out;
}

// Shaped like the live account observed 2026-12-07: "Dept - Type" categories in two styles, priority field almost
// always blank, no logged time, a one-hour default estimate everywhere, many sites, a full year.
export function liveShapedOrders({ now = new Date(), seed = 11 } = {}) {
  const r = rng(seed); const DAY = 864e5; const nowMs = now.getTime();
  const CAT = ['IT - Standard IT', 'M - Cosmetic Standard', 'M - Miscellaneous Standard', 'M - Cosmetic - LEVEL 2', 'M - Plumbing Standard', 'M - Cosmetic - LEVEL 1', 'M - Appliances Standard', 'M - Cosmetic Urgent', 'M - Plumbing - LEVEL 2', 'M - Electrical Standard', 'IT - Equipment - LEVEL 2', 'M - HVAC Urgent', 'V - Pest Standard', 'V - Appliance Standard', ''];
  const W = [0.12, 0.11, 0.08, 0.08, 0.07, 0.05, 0.05, 0.04, 0.04, 0.04, 0.04, 0.03, 0.04, 0.03, 0.18];
  const pick = () => { let x = r(), acc = 0; for (let i = 0; i < CAT.length; i++) { acc += W[i]; if (x <= acc) return CAT[i]; } return ''; };
  const out = []; let id = 5000;
  for (let d = 370; d >= 0; d--) {
    const dow = new Date(nowMs - d * DAY).getUTCDay();
    const n = Math.round((dow === 0 || dow === 6 ? 9 : 33) * (1 + 0.35 * ((370 - d) / 370)) + (r() - 0.5) * 10);
    for (let i = 0; i < n; i++) {
      const created = nowMs - d * DAY - Math.floor(r() * DAY); if (created > nowMs) continue;
      const cat = pick(); const site = 1 + Math.floor(r() ** 1.7 * 48);
      const slow = cat.startsWith('V') ? 9 : cat.includes('Cosmetic') ? 3 : 1.2;
      const delay = slow * (0.1 + r() * r() * 6);
      const stuck = r() < (cat.startsWith('V') ? 0.12 : cat.includes('Cosmetic') ? 0.06 : 0.015);
      let status = 'DONE'; if (r() < 0.015) status = 'ON_HOLD'; else if (r() < 0.02) status = 'CANCELED'; else if (stuck || created + delay * DAY > nowMs) status = 'OPEN';
      out.push({ id, sequentialId: id, status, priority: r() < 0.02 ? 'HIGH' : 'NONE', type: 'REACTIVE', createdAt: new Date(created).toISOString(), updatedAt: new Date(Math.min(nowMs, created + 3600e3)).toISOString(), completedAt: status === 'DONE' ? new Date(created + delay * DAY).toISOString() : null, categories: cat ? [cat] : [], location: { id: site, name: `Sample Site ${String(site).padStart(2, '0')} - a fairly long location name` }, times: [], expenditures: [], estimatedTime: 3600 });
      id++;
    }
  }
  return out;
}

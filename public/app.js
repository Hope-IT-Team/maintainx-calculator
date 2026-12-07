// MaintainX Data: the page. Sends the key to the local server, draws the report it gets back.
// Rules: the key is never stored (not in localStorage, not in a variable after the request); every piece of
// text that came from MaintainX (site names, categories) goes through esc() before it touches the page.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x, d = 0) => (x == null ? '–' : `${(x * 100).toFixed(d)}%`);
  const n1 = (x) => (x == null ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: 1 }));
  const n0 = (x) => (x == null ? '–' : Number(x).toLocaleString(undefined, { maximumFractionDigits: 0 }));
  const pill = (txt, cls) => `<span class="pill ${cls}">${esc(txt)}</span>`;

  const status = (msg, err) => { const s = $('#status'); s.textContent = msg || ''; s.className = err ? 'small err' : 'small'; };
  const busy = (b) => { $('#pull').disabled = b; };

  function readSettings() {
    return { windowDays: Number($('#win').value), fte: Number($('#fte').value), productivePct: Number($('#prod').value), targetUtil: Number($('#util').value), orgId: $('#org').value.trim() };
  }

  // a key saved on this computer (npm run key:set) means the box can be left empty
  let savedKey = false;
  (async () => {
    try {
      const d = await (await fetch('/api/key-status')).json();
      savedKey = !!(d && d.saved);
      if (savedKey) $('#key').placeholder = 'A key is saved on this computer. Leave empty to use it.';
    } catch { /* the pull itself will report a server problem */ }
  })();

  async function run() {
    const body = readSettings();
    const keyEl = $('#key');
    body.apiKey = keyEl.value.trim();
    if (!body.apiKey && !savedKey) { status('Paste your MaintainX API key first.', true); return; }
    busy(true);
    status('Pulling from MaintainX. For a large account this can take a few minutes...');
    let res, data;
    try {
      res = await fetch('/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      data = await res.json();
    } catch {
      status('Could not reach the server. Is it still running?', true); busy(false); return;
    }
    body.apiKey = undefined;
    if (!res.ok) {
      if (res.status === 401) keyEl.value = '';
      status(data && data.error ? data.error : 'The pull failed.', true); busy(false); return;
    }
    keyEl.value = ''; // the key is gone from this page as soon as the answer arrives
    resetAi();
    setupDials(data);
    status(`Done in ${data.meta.seconds} s.${savedKey ? '' : ' The key has been cleared from this page.'}`);
    render(data); busy(false);
    $('#pdf').classList.remove('hidden');
    $('#report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- the report (rebuilt 2026-12-07: "page one doesnt give me much", "theres too much") ----------
  // Page 1 answers: completion rate, who needs help, priority, what shows up most. Then trend and regression,
  // then sites and work types, then the data checks. Anything that cannot be known is left out, not shown as 0.
  function table(cols, rows, filterable) {
    const head = cols.map((c) => `<th class="${c.n ? 'n' : ''}">${esc(c.h)}</th>`).join('');
    const body = rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.n ? 'n' : ''}">${c.raw ? c.f(r) : esc(c.f(r))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="small">Nothing to show.</td></tr>`;
    return `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody${filterable ? ' data-filterable' : ''}>${body}</tbody></table></div>`;
  }
  const VERDICT = { 'Needs help': 'bad', Watch: 'warn', 'Keeping up': 'ok' };
  const RESULT = { Error: 'bad', Warning: 'warn', Note: 'info', Pass: 'ok' };
  const needTable = (head, rows, filterable) => table([
    { h: head, f: (r) => r.name },
    { h: 'Opened', n: 1, f: (r) => n0(r.opened) },
    { h: 'Completed', n: 1, f: (r) => pct(r.completion) },
    { h: 'Open', n: 1, f: (r) => n0(r.open) },
    { h: '30+ days', n: 1, f: (r) => n0(r.over30) },
    { h: 'Days to close', n: 1, f: (r) => n1(r.medianDays) },
    { h: 'Status', raw: 1, f: (r) => pill(r.verdict, VERDICT[r.verdict]) },
  ], rows, filterable);

  function trendChart(g) {
    const s = g.series, f = g.forecast, total = s.length + f.length;
    const W = 640, H = 200, L = 36, B = 22, T = 8;
    const max = Math.max(1, ...s.map((r) => Math.max(r.created, r.completed)), ...f.map((r) => r.high));
    const X = (i) => (L + (W - L - 12) * (i / (total - 1))).toFixed(1);
    const Y = (v) => (T + (H - T - B) * (1 - v / max)).toFixed(1);
    const line = (cls, pts) => `<polyline class="${cls}" points="${pts.map(([i, v]) => `${X(i)},${Y(v)}`).join(' ')}"/>`;
    let out = '';
    for (const q of [0, 0.5, 1]) out += `<line class="ax" x1="${L}" x2="${W - 12}" y1="${Y(max * q)}" y2="${Y(max * q)}"/><text x="${L - 4}" y="${Number(Y(max * q)) + 4}" text-anchor="end">${n0(max * q)}</text>`;
    const band = f.map((r, i) => `${X(s.length + i)},${Y(r.high)}`).concat(f.map((r, i) => `${X(s.length + i)},${Y(r.low)}`).reverse());
    out += `<polygon class="band" points="${band.join(' ')}"/>`;
    out += line('l1', s.map((r, i) => [i, r.created])) + line('l2', s.map((r, i) => [i, r.completed]));
    out += line('lt', s.map((r, i) => [i, r.fit])) + line('lf', f.map((r, i) => [s.length + i, r.expected]));
    const step = Math.max(1, Math.round(total / 8));
    const all = s.concat(f);
    for (let i = 0; i < all.length; i += step) out += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle">${esc(all[i].week.slice(5))}</text>`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly work orders, trend and forecast">${out}</svg>`;
  }

  // ---------- hiring signal (history-based model) ----------
  const hireLine = (F) => `Index ${F.index ?? '–'}/100 (${F.band || 'no reading'}); ${F.streak} of 3 months at 70+. Staff needed about ${n1(F.required)} against ${n1(F.fte)} (${F.dept} orders).`;
  function hiringSection(F) {
    if (!F) return '';
    let h = '<h2 class="np">Hiring signal and forecast</h2>';
    if (!F.available) return `${h}<div class="card flag"><p>${esc(F.reason)}</p></div>`;
    const end = F.forecast[F.forecast.length - 1];
    h += `<div class="tiles">
      <div class="tile"><b>${F.index ?? '–'}</b><span>Hiring index for ${esc(F.latestMonth)} (0 to 100)</span></div>
      <div class="tile"><b>${F.streak} of 3</b><span>Months in a row at 70 or more</span></div>
      <div class="tile"><b>${n1(F.required)}</b><span>Staff needed now (you have ${n1(F.fte)})</span></div>
      <div class="tile"><b>${n1(end.staffNeeded)}</b><span>Staff needed in ${F.horizon} months</span></div></div>
      <div class="card ${F.triggered ? 'stop' : F.index >= 50 ? 'flag' : 'good'}"><p><b>${F.triggered ? 'Hiring trigger met.' : 'Hiring trigger not met.'}</b> ${esc(F.band || '')}. ${F.firstShortMonth ? `On these settings demand passes what the team can sustain in month ${F.firstShortMonth}.` : `On these settings the team covers demand for the next ${F.horizon} months.`}</p></div>
      <div class="cols"><div><h3>What drives the index</h3>${table([{ h: 'Indicator', f: (r) => r.name }, { h: 'Value', n: 1, f: (r) => pct(r.value) }, { h: 'Score', n: 1, f: (r) => (r.score == null ? '–' : r.score) }, { h: 'Weight', n: 1, f: (r) => pct(r.weight) }], F.indicators)}</div>
      <div><h3>Forecast</h3>${table([{ h: 'Months ahead', f: (r) => r.monthsAhead }, { h: F.weighted ? 'Work units' : 'Orders a month', n: 1, f: (r) => n0(r.demand) }, { h: 'Staff needed', n: 1, f: (r) => n1(r.staffNeeded) }, { h: 'Hires', n: 1, f: (r) => (r.hires == null ? '–' : r.hires) }], F.forecast)}</div></div>
      <h3>Month by month</h3>${table([{ h: 'Month', f: (r) => r.month }, { h: 'Submitted', n: 1, f: (r) => n0(r.submitted) }, { h: 'Completed', n: 1, f: (r) => n0(r.completed) }, { h: 'Open at month end', n: 1, f: (r) => n0(r.backlogEnd) }, { h: 'Days to close', n: 1, f: (r) => n1(r.medianDays) }, { h: 'Index', n: 1, f: (r) => (r.index == null ? '–' : r.index) }], F.history)}
      <p class="small"><b>Assumptions:</b> ${esc(F.dept)} orders only${F.excludedNoCategory ? ` (${n0(F.excludedNoCategory)} with no category are not counted)` : ''}; ${n1(F.fte)} staff in every past month; one person sustains ${n1(F.perFte)} ${F.weighted ? 'work units' : 'orders'} a month (${esc(F.perFteSource)}); demand growth ${n0(F.growthPct)}% a year; ${F.newSites ? `${n0(F.newSites)} new ${esc(F.siteSize)} site(s) at ${n1(F.siteSizes[F.siteSize])} a month each` : 'no new sites'}; extra backlog of ${n0(F.excessBacklog)} cleared over ${F.clearMonths} months. The weights and cut-offs are the proposed model, not yet validated. Because "sustainable" is learned from this team's own months, this can show demand outrunning the team, not that the team is too large.</p>`;
    return h;
  }

  // ---------- the dials: change a level, the report redraws ----------
  let current = null;
  const hfStatus = (msg, err) => { const s = $('#hfStatus'); s.textContent = msg || ''; s.className = err ? 'small err' : 'small'; };
  function showDials(d) {
    const F = d.hiring;
    $('#forecastDials').classList.toggle('hidden', !!d.site);
    if (!F) return;
    $('#dept').innerHTML = ['All'].concat(F.departments || []).map((x) => `<option value="${esc(x)}"${x === F.dept ? ' selected' : ''}>${esc(x)}</option>`).join('');
    $('#staff').value = String(F.fte);
    $('#perfte').placeholder = F.available ? `${F.autoPerFte} from history` : 'from history';
    $('#growth').placeholder = F.available ? `${F.autoGrowth} from trend` : 'from trend';
  }
  function setupDials(d) {
    current = d;
    $('#site').innerHTML = '<option value="">All sites</option>' + (d.sites || []).map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    for (const id of ['#perfte', '#growth']) $(id).value = '';
    $('#newsites').value = '0'; $('#size').value = 'typical'; $('#ahead').value = '6'; $('#clearm').value = '6'; $('#weighted').checked = false; // a new pull starts from the history
    showDials(d); $('#dials').classList.remove('hidden'); hfStatus('');
  }
  async function redraw(path, body, done) {
    hfStatus('Working...');
    try {
      const { res, data } = await post(path, body);
      if (!res.ok) { hfStatus(data.error, true); return; }
      current = data; showDials(data); render(data); resetAi(); hfStatus(done);
    } catch { hfStatus('Could not reach the server.', true); }
  }
  const updateForecast = () => redraw('/api/hiring', { dept: $('#dept').value, fte: $('#staff').value, perFte: $('#perfte').value, growthPct: $('#growth').value, newSites: $('#newsites').value, siteSize: $('#size').value, months: $('#ahead').value, clearMonths: $('#clearm').value, weighted: $('#weighted').checked }, 'Forecast updated in the report below.');
  $('#hf').addEventListener('submit', (e) => { e.preventDefault(); updateForecast(); });
  $('#reset').addEventListener('click', () => { $('#perfte').value = ''; $('#growth').value = ''; $('#newsites').value = '0'; $('#weighted').checked = false; $('#clearm').value = '6'; updateForecast(); });
  $('#site').addEventListener('change', () => redraw('/api/view', { site: $('#site').value }, $('#site').value ? 'Showing one site. Export PDF makes a report for it.' : 'Showing all sites.'));

  function render({ meta, report: R, hiring: F, site }) {
    const G = R.glance, H = G.headline, V = R.checks, Re = R.regression, HC = R.headcount;
    const analysed = (V.controls.find((c) => c[0] === 'Distinct orders analysed') || [])[1];
    let h = `<div class="card good screenonly"><p>${pill('LIVE from MaintainX', 'ok')} ${site ? pill(`Site: ${site}`, 'info') : ''} <span class="small">as of ${esc(R.asOfPacific)} (Pacific) &middot; last ${R.windowDays} days &middot; ${n0(analysed)} orders</span></p>${(meta.notes || []).map((t) => `<p class="small warn">${esc(t)}</p>`).join('')}</div>`;

    // page 1
    h += `<h2>At a glance</h2>
      <div class="card info"><table class="answers"><tbody>${G.bottomLine.concat(F && F.available ? [{ q: 'Hiring signal', a: hireLine(F) }] : []).map((b) => `<tr><th>${esc(b.q)}</th><td>${esc(b.a)}</td></tr>`).join('')}</tbody></table></div>
      <div class="tiles">
        <div class="tile"><b>${pct(H.completionRate)}</b><span>Completion rate</span></div>
        <div class="tile"><b>${pct(H.within7)}</b><span>Closed within 7 days</span></div>
        <div class="tile"><b>${n0(H.open)}</b><span>Open now (+${n0(H.onHold)} on hold)</span></div>
        <div class="tile"><b>${n0(H.over30)}</b><span>Open more than 30 days</span></div>
      </div>
      <h3>Departments</h3>${needTable('Department', G.departments)}
      <h3>Where help is needed most</h3>${G.help.length ? needTable('Type of work', G.help) : '<p class="small">Nothing trips the warning rules.</p>'}
      <div class="cols">
        <div><h3>What shows up most</h3><div class="aging wide">${G.common.map((c) => `<div><span>${esc(c.name)}</span><span class="bar"><i data-w="${(c.opened / Math.max(1, G.common[0].opened)) * 100}"></i></span><span>${pct(c.share)}</span></div>`).join('')}</div></div>
        <div><h3>Priority</h3>${table([{ h: 'Level', f: (r) => r.name }, { h: 'Opened', n: 1, f: (r) => n0(r.opened) }, { h: 'Open', n: 1, f: (r) => n0(r.open) }, { h: 'Days to close', n: 1, f: (r) => n1(r.medianDays) }], G.priority)}</div>
      </div>
      <p class="small screenonly">Needs help = two or more warning signs, Watch = one (rules under Data checks). M is read as Maintenance, V as Vendor.${HC.usable ? '' : ' Headcount not calculated: no logged time.'}</p>`;

    h += hiringSection(F);

    // page 3
    h += `<h2 class="np">Trend and regression</h2>`;
    if (Re.available) {
      h += `<div class="card"><div class="legend"><span><i class="sw-c"></i>Opened per week</span><span><i class="sw-d"></i>Completed per week</span><span class="small">dashed: trend &middot; shaded: 4-week forecast (95%)</span></div>${trendChart(Re)}
        <p class="small">${n0(Re.weeksUsed)} full weeks, ${esc(Re.from)} to ${esc(Re.to)} (week starting Monday, Pacific).</p></div>
        ${table([
          { h: 'Question', raw: 1, f: (m) => `<b>${esc(m.question)}</b><br><span class="small">${esc(m.name)}</span>` },
          { h: 'Answer', raw: 1, f: (m) => `${esc(m.reading)}${m.cautious ? '<br><span class="small warn">Neighbouring weeks resemble each other, so treat the p-value as optimistic.</span>' : ''}` },
          { h: 'Slope (95% range)', n: 1, raw: 1, f: (m) => `${m.slope}<br><span class="small">${m.ciLow} to ${m.ciHigh}</span>` },
          { h: 'R²', n: 1, f: (m) => (m.r2 == null ? '–' : m.r2.toFixed(2)) },
          { h: 'p', n: 1, f: (m) => (m.pBelow ? '<0.001' : m.p.toFixed(3)) },
        ], Re.models)}
        <h3>Next four weeks, if the pattern holds</h3>
        ${table([{ h: 'Week of', f: (r) => r.week }, { h: 'Expected orders', n: 1, f: (r) => n0(r.expected) }, { h: 'Likely range (95%)', n: 1, f: (r) => `${n0(r.low)} to ${n0(r.high)}` }], Re.forecast)}
        <p class="small">p below 0.05 means the pattern is unlikely to be chance. R² is the share of week-to-week swing the line explains. These show what moves together, not what causes it. Holidays and season are not modelled.</p>`;
    } else {
      h += `<div class="card flag"><p>No regression: ${esc(Re.reason)}</p></div>`;
    }
    if (HC.usable) {
      h += `<h3>Staff needed</h3>${table([{ h: 'If productive time is', f: (r) => `${Math.round(r.productive * 100)}%` }, { h: `FTE needed at ${Math.round(R.inputs.targetUtil * 100)}% utilization`, n: 1, f: (r) => n1(r.fteNeeded) }, { h: `More than the ${n1(R.inputs.fte)} you have`, n: 1, f: (r) => (r.additional == null ? '–' : r.additional) }], HC.sensitivity)}`;
    }

    // page 3
    h += `<h2 class="np">Sites that need attention</h2>${needTable('Site', G.sites.slice(0, 12))}
      <details><summary>All ${n0(G.sites.length)} sites</summary><label for="sf">Find a site</label><input id="sf" type="search" placeholder="Type part of a site name" class="finder">${needTable('Site', G.sites, true)}</details>
      <h2>Types of work</h2>${needTable('Type of work', G.workTypes)}
      <h2>Waiting longest</h2>${table([{ h: 'Order #', f: (r) => r.id }, { h: 'Site', f: (r) => r.site }, { h: 'Type of work', f: (r) => r.workType }, { h: 'Level', f: (r) => r.level }, { h: 'Days open', n: 1, f: (r) => n0(r.ageDays) }], G.oldest)}`;

    // page 4
    h += `<h2 class="np">Data checks</h2><div class="checks">`;
    if (R.warnings && R.warnings.length) h += `<div class="card stop"><ul class="plain">${R.warnings.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    h += `${table([
        { h: 'Check', raw: 1, f: (c) => `${esc(c.check)}<br><span class="small">${esc(c.dimension)} &middot; fix: ${esc(c.fix)}</span>` },
        { h: 'Result', raw: 1, f: (c) => pill(c.result, RESULT[c.result]) },
        { h: 'Orders', n: 1, f: (c) => n0(c.failing) },
        { h: 'Share', n: 1, f: (c) => (c.failing && c.share < 0.01 ? '<1%' : pct(c.share)) },
        { h: 'Affects', f: (c) => c.affects },
        { h: 'Examples', f: (c) => c.examples.join(', ') },
      ], V.rows)}
      <h3>Control totals ${V.tiesOut ? pill('ties out', 'ok') : pill('does not tie out', 'bad')}</h3>
      ${table([{ h: 'Count', f: (r) => r[0] }, { h: 'Orders', n: 1, f: (r) => n0(r[1]) }], V.controls)}
      <p class="small">To check us: run the same period in MaintainX and compare "Opened in the period". Not measured: time in each status and reopen rate (MaintainX keeps no status history), and anything per person (left out on purpose).</p>
      <p class="small">Warning signs used on page one: under 85% completed; a quarter or more of open work older than 30 days; closing at least twice as slowly as average. Department and level are read from category names; M is read as Maintenance and V as Vendor.</p></div>`;

    $('#report').innerHTML = h;
    document.querySelectorAll('#report [data-w]').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
    const sf = $('#sf');
    if (sf) sf.addEventListener('input', () => { const q = sf.value.trim().toLowerCase(); document.querySelectorAll('tbody[data-filterable] tr').forEach((tr) => { tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none'; }); });
  }

  // ---------- AI commentary (OpenRouter), 2026-12-07 ----------
  // Models often answer in light markdown. Escape first, then turn headings, lists and bold into HTML.
  const md = (text) => {
    const out = []; let list = null; const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const close = () => { if (list) out.push(`</${list}>`); list = null; };
    for (const raw of String(text).split('\n')) {
      const l = raw.trim(); const plain = l.replace(/\*\*/g, '').replace(/:$/, '');
      const item = l.match(/^(?:[-*\u2022]|\d+[.)])\s+(.*)$/);
      const head = l.match(/^#{1,6}\s+(.*)$/) || (/^(what stands out|who needs help|is it time to hire|what would change the answer|what to check next)$/i.test(plain) ? [l, plain] : null);
      if (item) { const tag = /^\d/.test(l) ? 'ol' : 'ul'; if (list !== tag) { close(); out.push(`<${tag} class="plain">`); list = tag; } out.push(`<li>${inline(item[1])}</li>`); continue; }
      close();
      if (head) out.push(`<h4>${inline(head[1])}</h4>`); else if (l) out.push(`<p>${inline(l)}</p>`);
    }
    close(); return out.join('');
  };
  let models = [], previewId = null, tokens = 0, maxOut = 0, answer = '';
  const EMPTY = '<p class="small noprint">The AI\'s answer will appear here after you press Send.</p>';
  const showOut = (html, text = '') => { answer = text; $('#aiOut').innerHTML = html; $('#aiCopy').classList.toggle('hidden', !text); };
  const aiStatus = (msg, err) => { const s = $('#aiStatus'); s.textContent = msg || ''; s.className = err ? 'small err' : 'small'; };
  const post = async (path, body) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { res, data: await res.json() };
  };
  function resetPreview() {
    previewId = null; $('#aiSend').disabled = true; $('#sentBox').classList.add('hidden'); $('#sent').textContent = ''; $('#est').textContent = ''; aiStatus('');
  }
  function resetAi() { resetPreview(); showOut(EMPTY); } // a new report or Clear: the old answer no longer applies
  function showEstimate() {
    const m = models.find((x) => x.id === $('#model').value);
    $('#est').textContent = previewId && m ? `Worst case about $${((tokens * m.inPerM + maxOut * m.outPerM) / 1e6).toFixed(3)} for this run.` : '';
  }
  function fillModels(selected) {
    const zdrOnly = $('#zdr').checked;
    const list = models.filter((m) => !zdrOnly || m.zdr);
    const want = list.some((m) => m.id === selected) ? selected : '';
    $('#model').innerHTML = `<option value="">Pick a model</option>` + list.map((m) => `<option value="${esc(m.id)}"${m.id === want ? ' selected' : ''}>${esc(m.id)}  ($${m.inPerM.toFixed(2)} in / $${m.outPerM.toFixed(2)} out per million)</option>`).join('');
    showEstimate();
  }
  async function loadModels() {
    try {
      const res = await fetch('/api/ai/models'); const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      models = data.models; fillModels(data.defaultModel);
    } catch (e) { $('#model').innerHTML = '<option value="">Model list unavailable</option>'; aiStatus((e && e.message) || 'Could not load the model list.', true); }
  }
  async function doPreview() {
    resetPreview();
    try {
      const { res, data } = await post('/api/ai/preview', { includeSiteNames: $('#names').checked, question: $('#question').value });
      if (!res.ok) { aiStatus(data.error, true); return; }
      previewId = data.previewId; tokens = data.approxTokens; maxOut = data.maxOutputTokens;
      $('#sent').textContent = data.messages.map((m) => `--- ${m.role} ---\n${m.content}`).join('\n\n');
      $('#sentBox').classList.remove('hidden'); $('#sentBox').open = true; $('#aiSend').disabled = false; showEstimate();
      aiStatus('Read it, then press Send. Nothing has left this computer.');
    } catch { aiStatus('Could not reach the server.', true); }
  }
  async function doSend() {
    const keyEl = $('#orkey');
    if (!keyEl.value.trim()) { aiStatus('Paste your OpenRouter key first.', true); return; }
    if (!$('#model').value) { aiStatus('Pick a model first.', true); return; }
    if (!Number($('#cap').value)) $('#cap').value = '0.25'; // a blank limit means the default (seen 2026-12-07: blank refused the send)
    $('#aiSend').disabled = true; $('#aiPreview').disabled = true; aiStatus('Sending. This can take a minute...');
    showOut('<p class="small">Waiting for the model...</p>');
    try {
      const { res, data } = await post('/api/ai/run', { previewId, orKey: keyEl.value.trim(), model: $('#model').value, zdr: $('#zdr').checked, maxCostUsd: Number($('#cap').value) });
      if (!res.ok) { if (res.status === 401) keyEl.value = ''; aiStatus(data.error, true); showOut(`<p class="err">No answer: ${esc(data.error)}</p>`); }
      else {
        keyEl.value = '';
        aiStatus('Done. The key has been cleared from this page.');
        const bad = data.check.unverified;
        showOut(`<p>${pill('AI commentary: check before relying on it', 'warn')} <span class="small">${esc(data.model)}${data.costUsd == null ? '' : ` &middot; cost $${data.costUsd.toFixed(4)}`}</span></p>
          ${bad.length ? `<p class="warn">Number check: ${bad.length} figure(s) are NOT in the data that was sent: <b>${esc(bad.join(', '))}</b>. Do not quote them.</p>` : `<p class="small">Number check: all ${data.check.checked} figure(s) appear in the data sent. This does not prove they are used correctly.</p>`}
          <div class="answer">${md(data.text)}</div>`, data.text);
      }
    } catch { aiStatus('Could not reach the server.', true); showOut('<p class="err">No answer: could not reach the server.</p>'); }
    $('#aiPreview').disabled = false; $('#aiSend').disabled = !previewId;
  }
  async function clearAll() {
    $('#key').value = ''; $('#orkey').value = ''; $('#question').value = ''; $('#report').innerHTML = ''; $('#pdf').classList.add('hidden'); $('#dials').classList.add('hidden'); current = null; resetAi();
    try { await post('/api/clear', {}); status('Cleared. The report is gone from this page and from the server.'); }
    catch { status('Cleared this page, but could not reach the server.', true); }
  }
  $('#aiPreview').addEventListener('click', doPreview);
  $('#ai').addEventListener('submit', (e) => { e.preventDefault(); doSend(); });
  $('#zdr').addEventListener('change', () => fillModels($('#model').value));
  $('#model').addEventListener('change', showEstimate);
  $('#names').addEventListener('change', resetPreview);
  $('#question').addEventListener('input', () => { if (previewId) resetPreview(); });
  $('#aiCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(answer); aiStatus('Copied.'); }
    catch { aiStatus('Could not copy. Select the text and copy it by hand.', true); }
  });
  $('#clear').addEventListener('click', clearAll);
  loadModels();

  $('#f').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  $('#pdf').addEventListener('click', async () => {
    $('#pdf').disabled = true; status('Making the PDF...');
    try {
      const answered = !!$('#aiOut .answer'); // include the AI draft only if there is one
      const { res, data } = await post('/api/export/pdf', { reportHtml: $('#report').innerHTML, aiHtml: answered ? $('#aiOut').innerHTML : '' });
      status(res.ok ? `PDF saved to ${data.saved}${data.opened ? ' and opened.' : '.'}` : data.error, !res.ok);
    } catch { status('Could not reach the server.', true); }
    $('#pdf').disabled = false;
  });
})();

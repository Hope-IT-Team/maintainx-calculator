// Every figure the dashboard and the PDF show is drawn here, from the same data, so they cannot disagree.
// Pure functions: data in, HTML out. No network, no page access. The browser loads this before app.js; the
// command line and the tests run it directly (lib/draw.mjs). All text from MaintainX goes through esc().
// No style="" attributes (the page's security policy blocks them): bar widths are data-w, set by app.js.
(function (root) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x) => (x == null ? '–' : `${(x * 100).toFixed(0)}%`);
  const n1 = (x) => (x == null ? '–' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 1 }));
  const n0 = (x) => (x == null ? '–' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 0 }));
  const pill = (txt, cls) => `<span class="pill ${cls}">${esc(txt)}</span>`;
  const VERDICT = { 'Needs help': 'bad', Watch: 'warn', 'Keeping up': 'ok' };
  const RESULT = { Error: 'bad', Warning: 'warn', Note: 'info', Pass: 'ok' };

  // cols: { h, f, n (numeric), raw (f returns HTML), opt (hidden on narrow screens) }
  function table(cols, rows, empty) {
    const cls = (c) => [c.n ? 'n' : '', c.opt ? 'opt' : ''].filter(Boolean).join(' ');
    const head = cols.map((c) => `<th class="${cls(c)}">${esc(c.h)}</th>`).join('');
    const body = rows.map((r) => `<tr>${cols.map((c) => `<td class="${cls(c)}">${c.raw ? c.f(r) : esc(c.f(r))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="small">${esc(empty || 'Nothing to show.')}</td></tr>`;
    return `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  const needTable = (head, rows, rules, empty) => table([
    { h: head, f: (r) => r.name },
    { h: 'Opened', n: 1, opt: 1, f: (r) => n0(r.opened) },
    { h: 'Completed', n: 1, f: (r) => pct(r.completion) },
    { h: 'Open', n: 1, f: (r) => n0(r.open) },
    { h: `${rules.agedDays}+ days`, n: 1, f: (r) => n0(r.over30) },
    { h: 'Days to close', n: 1, opt: 1, f: (r) => n1(r.medianDays) },
    { h: 'Status', raw: 1, f: (r) => pill(r.verdict, VERDICT[r.verdict]) },
  ], rows, empty);
  const bars = (rows) => {
    const max = Math.max(1, ...rows.map((r) => r.opened));
    return `<div class="aging wide">${rows.map((c) => `<div><span>${esc(c.name)}</span><span class="bar"><i data-w="${(c.opened / max) * 100}"></i></span><span>${pct(c.share)}</span></div>`).join('')}</div>`;
  };
  const priorityTable = (G) => table([{ h: 'Level', f: (r) => r.name }, { h: 'Opened', n: 1, f: (r) => n0(r.opened) }, { h: 'Open', n: 1, f: (r) => n0(r.open) }, { h: 'Days to close', n: 1, f: (r) => n1(r.medianDays) }], G.priority);

  // ---------- charts ----------
  function weeklyChart(g) {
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
  const legend = (g) => `<div class="legend"><span><i class="sw-c"></i>Opened per week</span><span><i class="sw-d"></i>Completed per week</span><span class="small">dashed: trend &middot; shaded: ${g.ahead || g.forecast.length}-week forecast (95%)</span></div>`;
  // staff needed in each month ahead, against the staff you have
  function staffChart(F) {
    const W = 640, H = 190, L = 36, B = 24, T = 16;
    const max = Math.max(F.fte, ...F.forecast.map((r) => r.staffNeeded || 0)) * 1.12 || 1;
    const Y = (v) => T + (H - T - B) * (1 - v / max);
    const gw = (W - L - 12) / F.forecast.length; const bw = Math.min(46, gw * 0.6);
    let out = `<line class="ax" x1="${L}" x2="${W - 12}" y1="${Y(0)}" y2="${Y(0)}"/>`;
    F.forecast.forEach((r, i) => {
      const x = L + i * gw + (gw - bw) / 2, v = r.staffNeeded || 0;
      out += `<rect class="${r.hires > 0 ? 'short' : 'c'}" x="${x.toFixed(1)}" y="${Y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}" rx="3"/><text x="${(x + bw / 2).toFixed(1)}" y="${(Y(v) - 4).toFixed(1)}" text-anchor="middle">${n1(v)}</text><text x="${(x + bw / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">month ${r.monthsAhead}</text>`;
    });
    out += `<line class="have" x1="${L}" x2="${W - 12}" y1="${Y(F.fte).toFixed(1)}" y2="${Y(F.fte).toFixed(1)}"/>`;
    return `<p class="small">Bars: staff needed (amber means short). Dashed line: the ${n1(F.fte)} you have.</p><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Staff needed by month against staff you have">${out}</svg>`;
  }

  // ---------- shared blocks ----------
  const hireLine = (F) => `Index ${F.index ?? '–'}/100 (${F.band || 'no reading'}); ${F.streak} of ${F.triggerMonths} months at ${F.trigger}+. Staff needed about ${n1(F.required)} against ${n1(F.fte)} (${F.dept} orders).`;
  const assumptions = (F) => `<p class="small"><b>Assumptions:</b> ${esc(F.dept)} orders only${F.excludedNoCategory ? ` (${n0(F.excludedNoCategory)} with no category are not counted)` : ''}; ${n1(F.fte)} staff in every past month; one person sustains ${n1(F.perFte)} ${F.weighted ? 'work units' : 'orders'} a month (${esc(F.perFteSource)}); demand growth ${n0(F.growthPct)}% a year; ${F.newSites ? `${n0(F.newSites)} new ${esc(F.siteSize)} site(s) at ${n1(F.siteSizes[F.siteSize])} a month each` : 'no new sites'}; extra backlog of ${n0(F.excessBacklog)} cleared over ${F.clearMonths} months. The weights and cut-offs are the proposed model, not yet validated. Because "sustainable" is learned from this team's own months, this can show demand outrunning the team, not that the team is too large.</p>`;
  const indicatorTable = (F) => table([{ h: 'Indicator', f: (r) => r.name }, { h: 'Value', n: 1, f: (r) => pct(r.value) }, { h: 'Score', n: 1, f: (r) => (r.score == null ? '–' : r.score) }, { h: 'Weight', n: 1, opt: 1, f: (r) => pct(r.weight) }], F.indicators);
  const forecastTable = (F) => table([{ h: 'Months ahead', f: (r) => r.monthsAhead }, { h: F.weighted ? 'Work units' : 'Orders a month', n: 1, f: (r) => n0(r.demand) }, { h: 'Staff needed', n: 1, f: (r) => n1(r.staffNeeded) }, { h: 'Hires', n: 1, f: (r) => (r.hires == null ? '–' : r.hires) }], F.forecast);
  const historyTable = (F) => table([{ h: 'Month', f: (r) => r.month }, { h: 'Submitted', n: 1, f: (r) => n0(r.submitted) }, { h: 'Completed', n: 1, f: (r) => n0(r.completed) }, { h: 'Open at month end', n: 1, opt: 1, f: (r) => n0(r.backlogEnd) }, { h: 'Days to close', n: 1, opt: 1, f: (r) => n1(r.medianDays) }, { h: 'Index', n: 1, f: (r) => (r.index == null ? '–' : r.index) }], F.history);
  const verdictCard = (F) => `<div class="card ${F.triggered ? 'stop' : F.index >= 50 ? 'flag' : 'good'}"><p><b>${F.triggered ? 'Hiring trigger met.' : 'Hiring trigger not met.'}</b> ${esc(F.band || '')}. ${F.firstShortMonth ? `On these settings demand passes what the team can sustain in month ${F.firstShortMonth}.` : `On these settings the team covers demand for the next ${F.horizon} months.`}</p></div>`;
  const modelTable = (Re) => table([
    { h: 'Question', raw: 1, f: (m) => `<b>${esc(m.question)}</b><br><span class="small">${esc(m.name)}</span>` },
    { h: 'Answer', raw: 1, f: (m) => `${esc(m.reading)}${m.cautious ? '<br><span class="small warn">Neighbouring weeks resemble each other, so treat the p-value as optimistic.</span>' : ''}` },
    { h: 'Slope (95% range)', n: 1, raw: 1, opt: 1, f: (m) => `${m.slope}<br><span class="small">${m.ciLow} to ${m.ciHigh}</span>` },
    { h: 'R²', n: 1, opt: 1, f: (m) => (m.r2 == null ? '–' : m.r2.toFixed(2)) },
    { h: 'p', n: 1, opt: 1, f: (m) => (m.pBelow ? '<0.001' : m.p.toFixed(3)) },
  ], Re.models);
  const weekTable = (Re) => table([{ h: 'Week of', f: (r) => r.week }, { h: 'Expected orders', n: 1, f: (r) => n0(r.expected) }, { h: 'Likely range (95%)', n: 1, f: (r) => `${n0(r.low)} to ${n0(r.high)}` }], Re.forecast);
  const REG_NOTE = '<p class="small">p below 0.05 means the pattern is unlikely to be chance. R² is the share of week-to-week swing the line explains. These show what moves together, not what causes it. Holidays and season are not modelled.</p>';
  const checkTable = (rows) => table([
    { h: 'Check', raw: 1, f: (c) => `${esc(c.check)}<br><span class="small">${esc(c.dimension)} &middot; fix: ${esc(c.fix)}</span>` },
    { h: 'Result', raw: 1, f: (c) => pill(c.result, RESULT[c.result]) },
    { h: 'Orders', n: 1, f: (c) => n0(c.failing) },
    { h: 'Share', n: 1, opt: 1, f: (c) => (c.failing && c.share < 0.01 ? '<1%' : pct(c.share)) },
    { h: 'Affects', opt: 1, f: (c) => c.affects },
    { h: 'Examples', opt: 1, f: (c) => c.examples.join(', ') },
  ], rows, 'Every check passed.');
  const controls = (V) => `<h3>Control totals ${V.tiesOut ? pill('ties out', 'ok') : pill('does not tie out', 'bad')}</h3>${table([{ h: 'Count', f: (r) => r[0] }, { h: 'Orders', n: 1, f: (r) => n0(r[1]) }], V.controls)}`;
  const ruleText = (rules) => `Warning signs: under ${Math.round(rules.lowCompletion * 100)}% completed; ${Math.round(rules.agedShare * 100)}% or more of open work older than ${rules.agedDays} days; closing at least ${rules.slowFactor} times as slowly as average. Two or more = Needs help, one = Watch. Department and level are read from category names; M is read as Maintenance and V as Vendor.`;
  const oldestTable = (G) => table([{ h: 'Order #', f: (r) => r.id }, { h: 'Site', f: (r) => r.site }, { h: 'Type of work', f: (r) => r.workType }, { h: 'Level', opt: 1, f: (r) => r.level }, { h: 'Days open', n: 1, f: (r) => n0(r.ageDays) }], G.oldest);

  // ---------- the dashboard sections ----------
  const kpi = (value, label, note, tone) => `<div class="kpi ${tone || ''}"><span class="lab">${esc(label)}</span><b>${esc(value)}</b><span class="note">${esc(note || '')}</span></div>`;
  const panel = (title, body, cls) => `<article class="panel ${cls || ''}"><h2>${esc(title)}</h2>${body}</article>`;

  // What a director should look at first, in order of seriousness.
  function attention(d) {
    const { report: R, hiring: F } = d, G = R.glance, out = [];
    if (F && F.available && F.triggered) out.push(['bad', 'Hiring trigger met', hireLine(F)]);
    for (const h of G.help.slice(0, 3)) out.push([h.verdict === 'Needs help' ? 'bad' : 'warn', h.name, h.why]);
    const sites = G.sites.filter((s) => s.verdict === 'Needs help');
    if (!d.site && sites.length) out.push(['bad', `${sites.length} site(s) need help`, sites.slice(0, 3).map((s) => s.name).join('; ')]);
    if (F && F.available && !F.triggered && F.index >= 50) out.push(['warn', `Hiring index ${F.index}`, `${F.band}. ${F.streak} of ${F.triggerMonths} months at ${F.trigger}+.`]);
    for (const w of (R.warnings || []).slice(0, 1)) out.push(['info', 'Data limit', w]);
    return out.length ? `<ul class="attention">${out.slice(0, 6).map(([tone, title, text]) => `<li class="${tone}"><b>${esc(title)}</b><span>${esc(text)}</span></li>`).join('')}</ul>` : '<p class="small">Nothing trips the warning rules right now.</p>';
  }

  function overview(d) {
    const { report: R, hiring: F } = d, G = R.glance, H = G.headline, rules = G.rules;
    const delta = H.within7Recent != null && H.within7Before != null ? H.within7Recent - H.within7Before : null;
    let out = '<div class="kpis">';
    out += kpi(pct(H.completionRate), 'Completion rate', `${n0(H.done)} of ${n0(H.opened)} opened`, H.completionRate == null ? '' : H.completionRate >= 0.9 ? 'ok' : H.completionRate >= rules.lowCompletion ? 'warn' : 'bad');
    out += kpi(pct(H.within7), 'Closed within 7 days', delta == null ? '' : `${delta >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(delta * 100))} pts in the last 4 weeks`, delta == null ? '' : delta >= -0.03 ? 'ok' : 'warn');
    out += kpi(n0(H.open), 'Open now', `plus ${n0(H.onHold)} on hold`);
    out += kpi(n0(H.over30), `Open over ${rules.agedDays} days`, H.open ? `${pct(H.over30 / H.open)} of open work` : '', H.open && H.over30 / H.open >= rules.agedShare ? 'bad' : 'ok');
    out += kpi(`${n1(H.medianDays)} d`, 'Typical time to close', 'median calendar days');
    if (F && F.available) out += kpi(F.index == null ? '–' : String(F.index), 'Hiring index', F.band || '', F.triggered ? 'bad' : F.index >= 50 ? 'warn' : 'ok');
    out += '</div><div class="grid2">';
    out += panel('Needs your attention', attention(d));
    out += panel('Departments', needTable('Department', G.departments, rules));
    out += '</div>';
    if (R.regression.available) out += panel('Work in and work out', `${legend(R.regression)}${weeklyChart(R.regression)}`);
    out += `<div class="grid2">${panel('What shows up most', bars(G.common))}${panel('Priority', `${priorityTable(G)}<p class="small">Read from category names.</p>`)}</div>`;
    return out;
  }

  function hiring(d) {
    const F = d.hiring;
    if (d.site) return panel('Hiring', '<p>The hiring signal is about the whole team. Choose <b>All sites</b> to see it.</p>');
    if (!F) return '';
    if (!F.available) return panel('Hiring', `<p>${esc(F.reason)}</p>`);
    const end = F.forecast[F.forecast.length - 1];
    let out = '<div class="kpis">';
    out += kpi(F.index == null ? '–' : String(F.index), `Hiring index, ${F.latestMonth}`, F.band, F.triggered ? 'bad' : F.index >= 50 ? 'warn' : 'ok');
    out += kpi(`${F.streak} of ${F.triggerMonths}`, `Months at ${F.trigger} or more`, F.triggered ? 'trigger met' : 'trigger not met', F.triggered ? 'bad' : 'ok');
    out += kpi(n1(F.required), 'Staff needed now', `you have ${n1(F.fte)}`, F.hiresNow > 0 ? 'warn' : 'ok');
    out += kpi(n1(end.staffNeeded), `Needed in ${F.horizon} months`, end.hires > 0 ? `${end.hires} more than today` : 'covered', end.hires > 0 ? 'warn' : 'ok');
    out += `</div>${verdictCard(F)}<div class="grid2">${panel('Staff needed ahead', `${staffChart(F)}${forecastTable(F)}`)}${panel('What drives the index', `${indicatorTable(F)}`)}</div>`;
    out += panel('Month by month', historyTable(F));
    return out + assumptions(F);
  }

  function trends(d) {
    const Re = d.report.regression, HC = d.report.headcount, R = d.report;
    let out = '';
    if (!Re.available) out += panel('Trend', `<p>No regression: ${esc(Re.reason)}</p>`);
    else {
      out += panel(`Weekly volume${Re.dept === 'All' ? '' : `, ${Re.dept}`}`, `${legend(Re)}${weeklyChart(Re)}<p class="small">${n0(Re.weeksUsed)} full weeks, ${esc(Re.from)} to ${esc(Re.to)} (week starting Monday, Pacific).</p>`);
      out += `<div class="grid3">${Re.models.map((m) => `<article class="panel answerbox ${m.significant ? 'sig' : ''}"><h2>${esc(m.question)}</h2><p>${esc(m.reading)}</p><p class="small">${n0(m.n)} weeks &middot; slope ${m.slope} (${m.ciLow} to ${m.ciHigh}) &middot; R² ${m.r2 == null ? '–' : m.r2.toFixed(2)} &middot; p ${m.pBelow ? '&lt;0.001' : m.p.toFixed(3)}${m.cautious ? '<br><span class="warn">Weeks resemble their neighbours: treat p as optimistic.</span>' : ''}</p></article>`).join('')}</div>`;
      out += panel(`Next ${Re.forecast.length} weeks, if the pattern holds`, `${weekTable(Re)}${REG_NOTE}`);
    }
    if (HC.usable) out += panel('Staff needed by logged hours', table([{ h: 'If productive time is', f: (r) => `${Math.round(r.productive * 100)}%` }, { h: `FTE needed at ${Math.round(R.inputs.targetUtil * 100)}% utilization`, n: 1, f: (r) => n1(r.fteNeeded) }, { h: `More than the ${n1(R.inputs.fte)} you have`, n: 1, f: (r) => (r.additional == null ? '–' : r.additional) }], HC.sensitivity));
    return out;
  }

  const SORTS = {
    need: (a, b) => b.flags - a.flags || b.over30 - a.over30 || b.open - a.open,
    volume: (a, b) => b.opened - a.opened,
    completion: (a, b) => (a.completion ?? 2) - (b.completion ?? 2),
    waiting: (a, b) => b.over30 - a.over30,
    slow: (a, b) => (b.medianDays ?? -1) - (a.medianDays ?? -1),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  function filtered(rows, ui) {
    const q = String(ui.query || '').trim().toLowerCase();
    return rows.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!ui.status || r.verdict === ui.status)).sort(SORTS[ui.sort] || SORTS.need);
  }
  function sites(d, ui = {}) {
    const G = d.report.glance, rows = filtered(G.sites, ui);
    const count = (v) => G.sites.filter((s) => s.verdict === v).length;
    let out = `<div class="kpis">${kpi(n0(G.sites.length), 'Sites with work', '')}${kpi(n0(count('Needs help')), 'Need help', '', count('Needs help') ? 'bad' : 'ok')}${kpi(n0(count('Watch')), 'Watch', '', count('Watch') ? 'warn' : 'ok')}${kpi(n0(count('Keeping up')), 'Keeping up', '', 'ok')}</div>`;
    out += panel(`Sites (${n0(rows.length)})`, needTable('Site', rows, G.rules, 'No site matches those settings.'));
    out += panel('Waiting longest', oldestTable(G));
    return out;
  }
  function work(d, ui = {}) {
    const G = d.report.glance;
    const rows = filtered(G.allTypes.filter((t) => !ui.dept || t.name === ui.dept || t.name.startsWith(`${ui.dept} ·`)), { sort: ui.sort || 'volume', status: ui.status });
    return `${panel(`Types of work (${n0(rows.length)})`, needTable('Type of work', rows, G.rules, 'No type of work matches those settings.'))}<div class="grid2">${panel('What shows up most', bars(G.common))}${panel('Priority', priorityTable(G))}</div>`;
  }
  function quality(d, ui = {}) {
    const R = d.report, V = R.checks;
    const failed = V.rows.filter((c) => c.failing), errors = failed.filter((c) => c.result === 'Error').length;
    let out = `<div class="kpis">${kpi(`${V.rows.length - failed.length} of ${V.rows.length}`, 'Checks passed', '', failed.length ? 'warn' : 'ok')}${kpi(n0(errors), 'Errors', 'affect the figures', errors ? 'bad' : 'ok')}${kpi(V.tiesOut ? 'Yes' : 'No', 'Totals tie out', '', V.tiesOut ? 'ok' : 'bad')}${kpi(pct(R.readiness.doneWithLoggedTime), 'Finished with time logged', 'needed for headcount by hours', R.readiness.doneWithLoggedTime > 0.6 ? 'ok' : 'warn')}</div>`;
    if (R.warnings && R.warnings.length) out += `<div class="card stop"><ul class="plain">${R.warnings.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    out += panel('Checks', checkTable(ui.showPassed === false ? failed : V.rows));
    out += panel('Where every row went', `${controls(V)}<p class="small">To check us: run the same period in MaintainX and compare "Opened in the period". Not measured: time in each status and reopen rate (MaintainX keeps no status history), and anything per person (left out on purpose).</p><p class="small">${esc(ruleText(R.glance.rules))}</p>`);
    return out;
  }

  // ---------- the PDF / printable report ----------
  // include: which sections to print. Page one always answers the four questions.
  function report(d, include = {}) {
    const { meta = {}, report: R, hiring: F } = d, G = R.glance, H = G.headline, V = R.checks, Re = R.regression, HC = R.headcount, rules = G.rules;
    const on = (k) => include[k] !== false;
    let h = `<div class="card good screenonly"><p>${pill('LIVE from MaintainX', 'ok')}</p>${(meta.notes || []).map((t) => `<p class="small warn">${esc(t)}</p>`).join('')}</div>`;
    h += `<h2>At a glance</h2>
      <div class="card info"><table class="answers"><tbody>${G.bottomLine.concat(F && F.available ? [{ q: 'Hiring signal', a: hireLine(F) }] : []).map((b) => `<tr><th>${esc(b.q)}</th><td>${esc(b.a)}</td></tr>`).join('')}</tbody></table></div>
      <div class="tiles">
        <div class="tile"><b>${pct(H.completionRate)}</b><span>Completion rate</span></div>
        <div class="tile"><b>${pct(H.within7)}</b><span>Closed within 7 days</span></div>
        <div class="tile"><b>${n0(H.open)}</b><span>Open now (+${n0(H.onHold)} on hold)</span></div>
        <div class="tile"><b>${n0(H.over30)}</b><span>Open more than ${rules.agedDays} days</span></div>
      </div>
      <h3>Departments</h3>${needTable('Department', G.departments, rules)}
      <h3>Where help is needed most</h3>${G.help.length ? needTable('Type of work', G.help, rules) : '<p class="small">Nothing trips the warning rules.</p>'}
      <div class="cols"><div><h3>What shows up most</h3>${bars(G.common)}</div><div><h3>Priority</h3>${priorityTable(G)}</div></div>`;
    if (on('hiring') && F) {
      h += '<h2 class="np">Hiring signal and forecast</h2>';
      if (!F.available) h += `<div class="card flag"><p>${esc(F.reason)}</p></div>`;
      else {
        const end = F.forecast[F.forecast.length - 1];
        h += `<div class="tiles">
          <div class="tile"><b>${F.index ?? '–'}</b><span>Hiring index for ${esc(F.latestMonth)} (0 to 100)</span></div>
          <div class="tile"><b>${F.streak} of ${F.triggerMonths}</b><span>Months in a row at ${F.trigger} or more</span></div>
          <div class="tile"><b>${n1(F.required)}</b><span>Staff needed now (you have ${n1(F.fte)})</span></div>
          <div class="tile"><b>${n1(end.staffNeeded)}</b><span>Staff needed in ${F.horizon} months</span></div></div>
          ${verdictCard(F)}<div class="cols"><div><h3>What drives the index</h3>${indicatorTable(F)}</div><div><h3>Forecast</h3>${forecastTable(F)}</div></div>
          <h3>Month by month</h3>${historyTable(F)}${assumptions(F)}`;
      }
    }
    if (on('trends')) {
      h += `<h2 class="np">Trend and regression</h2>`;
      if (Re.available) h += `<div class="card">${legend(Re)}${weeklyChart(Re)}<p class="small">${n0(Re.weeksUsed)} full weeks, ${esc(Re.from)} to ${esc(Re.to)}${Re.dept === 'All' ? '' : `, ${esc(Re.dept)} only`}.</p></div>${modelTable(Re)}<h3>Next ${Re.forecast.length} weeks, if the pattern holds</h3>${weekTable(Re)}${REG_NOTE}`;
      else h += `<div class="card flag"><p>No regression: ${esc(Re.reason)}</p></div>`;
      if (HC.usable) h += `<h3>Staff needed by logged hours</h3>${table([{ h: 'If productive time is', f: (r) => `${Math.round(r.productive * 100)}%` }, { h: `FTE needed at ${Math.round(R.inputs.targetUtil * 100)}% utilization`, n: 1, f: (r) => n1(r.fteNeeded) }], HC.sensitivity)}`;
    }
    if (on('sites')) h += `<h2 class="np">Sites that need attention</h2>${needTable('Site', G.sites.slice(0, 12), rules)}<h2>Waiting longest</h2>${oldestTable(G)}`;
    if (on('work')) h += `<h2${on('sites') ? '' : ' class="np"'}>Types of work</h2>${needTable('Type of work', G.workTypes, rules)}`;
    if (on('quality')) {
      h += '<h2 class="np">Data checks</h2><div class="checks">';
      if (R.warnings && R.warnings.length) h += `<div class="card stop"><ul class="plain">${R.warnings.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
      h += `${checkTable(V.rows)}${controls(V)}<p class="small">To check us: run the same period in MaintainX and compare "Opened in the period". Not measured: time in each status and reopen rate (MaintainX keeps no status history), and anything per person (left out on purpose).</p><p class="small">${esc(ruleText(rules))}</p></div>`;
    }
    return h;
  }

  root.MXViews = { esc, pct, n0, n1, pill, overview, hiring, trends, sites, work, quality, report };
})(typeof window !== 'undefined' ? window : globalThis);

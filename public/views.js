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
  const hireLine = (F, W) => `Index ${F.index ?? '–'}/100 (${F.band || 'no reading'}); ${F.streak} of ${F.triggerMonths} months at ${F.trigger}+. ${W && W.available && W.complete ? `${draft(W) ? 'Draft from estimates: h' : 'H'}ours of work need ${n1(W.technicians)} technicians against ${n1(F.fte)} (${pct(W.measuredShare)} measured).` : `Pressure-based staff figure ${n1(F.required)} against ${n1(F.fte)}; hours not yet complete.`}`;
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
    if (F && F.available && F.triggered) out.push(['bad', 'Hiring trigger met', hireLine(F, d.workload)]);
    if (d.workload && d.workload.available && d.workload.complete && d.workload.hires > 0 && !draft(d.workload)) out.push(['warn', `Hours of work need ${n1(d.workload.technicians)} technicians`, `You have ${n1(d.workload.fte)}. See Workload.`]);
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
    const W = d.workload;
    out += `</div>${verdictCard(F)}${W && W.available ? `<div class="card info"><p><b>Workload method:</b> ${W.complete ? `${draft(W) ? 'draft: ' : ''}${n1(W.technicians)} technicians from hours of work (${pct(W.measuredShare)} measured).` : `no headcount yet; hours are set for ${pct(W.coverage)} of orders.`} The index above measures pressure; the Workload screen measures the work itself.</p></div>` : ''}<div class="grid2">${panel('Staff needed ahead', `${staffChart(F)}${forecastTable(F)}`)}${panel('What drives the index', `${indicatorTable(F)}`)}</div>`;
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

  // ---------- workload method: technicians = hours of work / hours one technician delivers ----------
  const SOURCE = { measured: 'ok', 'logged in MaintainX': 'ok', estimate: 'warn', 'not set': 'bad' };
  const workSum = (W) => {
    const A = W.assumptions;
    return table([{ h: 'Step', f: (r) => r[0] }, { h: 'Hours a month', n: 1, f: (r) => r[1] }], [
      ['Hours on work orders (orders a month × hours each)', n0(W.orderHours)],
      [`less work done by contractors (${n0(A.contractorPct)}%)`, `− ${n0(W.contractorHours)}`],
      [`plus preventive work not in MaintainX`, `+ ${n0(A.pmHoursMonth)}`],
      [`plus room turns (${n0(A.turnsMonth)} × ${n1(A.turnHours)} h)`, `+ ${n0(A.turnsMonth * A.turnHours)}`],
      [`plus on-call and other recurring work`, `+ ${n0(A.onCallHoursMonth)}`],
      ['= work to be done each month', n0(W.monthlyHours)],
      [`÷ one technician delivers (${n0(W.productiveYear)} a year = (${n0(A.paidHours)} − ${n0(A.timeOffHours)}) × ${n0(100 - A.travelPct - A.otherPct)}%)`, n1(W.productiveMonth)],
    ]);
  };
  // A headcount built on guesses, or missing whole kinds of work, must not read as a finding.
  const draft = (W) => W.measuredShare < 0.6 || W.extraHours === 0;
  const caveats = (W) => [W.measuredShare < 0.6 ? 'Most hours are estimates, not measurements.' : '', W.extraHours === 0 ? 'No preventive work, room turns or on-call time has been added, so the figure is likely low.' : ''].filter(Boolean).join(' ');
  const workVerdict = (W) => (W.complete
    ? `<div class="card ${draft(W) || W.hires > 0 ? 'flag' : 'good'}">${draft(W) ? `<p><b>A draft, not a finding.</b> ${caveats(W)}</p>` : ''}<p><b>On these hours the work needs about ${n1(W.technicians)} technicians</b> (${n1(W.low)} to ${n1(W.high)} if hours per order are 25% lower or higher). You have ${n1(W.fte)}: ${W.hires > 0 ? `${n0(W.hires)} short` : 'covered'}. ${pct(W.measuredShare)} of orders use measured hours; the rest are estimates.</p></div>`
    : `<div class="card flag"><p><b>No headcount yet.</b> Hours are set for ${pct(W.coverage)} of orders and 90% is needed. The part already covered needs at least ${n1(W.atLeast)} technicians.</p></div>`);
  const workStatic = (W) => table([{ h: 'Kind of work', f: (r) => r.name }, { h: 'Orders a month', n: 1, f: (r) => n1(r.perMonth) }, { h: 'Hours each', n: 1, f: (r) => (r.hours == null ? '–' : String(r.hours)) }, { h: 'Where the hours came from', raw: 1, f: (r) => pill(r.source, SOURCE[r.source]) }, { h: 'Hours a month', n: 1, f: (r) => n0(r.hoursPerMonth) }], W.rows);

  function workloadView(d) {
    if (d.site) return panel('Workload', '<p>The workload headcount is about the whole team. Choose <b>All sites</b> to see it.</p>');
    const W = d.workload;
    if (!W) return '';
    if (!W.available) return panel('Workload', `<p>${esc(W.reason)}</p>`);
    let out = '<div class="kpis">';
    out += kpi(W.complete ? n1(W.technicians) : 'Not yet', draft(W) && W.complete ? 'Technicians (draft)' : 'Technicians needed', W.complete ? `range ${n1(W.low)} to ${n1(W.high)}; you have ${n1(W.fte)}` : `at least ${n1(W.atLeast)} so far`, W.complete ? (draft(W) || W.hires > 0 ? 'warn' : 'ok') : 'warn');
    out += kpi(n0(W.monthlyHours), 'Work hours a month', `${n0(W.ordersPerMonth)} orders a month, ${esc(W.dept)}`);
    out += kpi(n1(W.productiveMonth), 'Hours a technician delivers', `a month; ${n0(W.productiveYear)} a year`);
    out += kpi(pct(W.coverage), 'Orders with hours', `${pct(W.measuredShare)} measured`, W.coverage >= 0.9 ? (W.measuredShare >= 0.6 ? 'ok' : 'warn') : 'bad');
    out += `</div>${workVerdict(W)}`;
    const editor = table([
      { h: 'Kind of work', f: (r) => r.name },
      { h: 'Orders a month', n: 1, opt: 1, f: (r) => n1(r.perMonth) },
      { h: 'Hours each', raw: 1, f: (r) => `<input class="hours" type="number" min="0.05" max="80" step="0.05" data-wt="${esc(r.name)}" data-was="${r.source === 'measured' || r.source === 'estimate' ? r.hours : ''}" data-measured="${r.source === 'measured' ? '1' : ''}" value="${r.source === 'measured' || r.source === 'estimate' ? r.hours : ''}" placeholder="${r.loggedHours == null ? 'not set' : `${r.loggedHours} logged`}" aria-label="Hours per order for ${esc(r.name)}">` },
      { h: 'Measured?', raw: 1, f: (r) => `<input type="checkbox" data-wm="${esc(r.name)}"${r.source === 'measured' ? ' checked' : ''} aria-label="These hours were measured for ${esc(r.name)}">` },
      { h: 'Source', raw: 1, opt: 1, f: (r) => pill(r.source, SOURCE[r.source]) },
      { h: 'Hours a month', n: 1, f: (r) => n0(r.hoursPerMonth) },
    ], W.rows, 'No orders in the last three full months for this department.');
    out += panel('Hours per kind of work', `<p class="small">Type the hands-on hours one order of each kind takes. Tick <b>Measured</b> when it comes from timing real work; leave it unticked for an estimate. Leave a box empty to use the time logged in MaintainX, when there is any. Orders a month = average of ${esc(W.months.join(', '))}.</p>${editor}<p class="actions"><button type="button" class="primary" data-act="save-hours">Save hours</button><button type="button" class="secondary" data-act="guess-hours">Fill empty boxes with starting guesses</button></p>`);
    out += `<div class="grid2">${panel('The sum', workSum(W))}${panel('Cross-check by units', W.ratios ? `${table([{ h: 'Rule of thumb', f: (r) => r[0] }, { h: 'Technicians', n: 1, f: (r) => n1(r[1]) }], [['1 per 50 units (assisted family housing, sample plan)', W.ratios.per50], ['1 per 100 units (apartment convention)', W.ratios.per100]])}<p class="small">${n0(W.ratios.units)} units. These are conventions, not standards. A large gap from the sum means one input is wrong.</p>` : '<p class="small">Enter the number of units served (in the settings above) to compare with common ratios.</p>')}</div>`;
    return out;
  }

  // ---------- "How it works": where every number comes from, with the current figures filled in ----------
  const eq = (text) => `<pre class="eq">${esc(text)}</pre>`;
  function methods(d) {
    const R = d && d.report, G = R && R.glance, H = G && G.headline, F = d && d.hiring, W = d && d.workload;
    const rules = (G && G.rules) || { lowCompletion: 0.85, agedDays: 30, agedShare: 0.25, slowFactor: 2 };
    const live = (text) => (text ? `<p class="live"><b>With your figures:</b> ${text}</p>` : '');
    let out = panel('How a report is made', `<ol class="plain">
      <li><b>Pull.</b> The calculator reads work orders from MaintainX (read-only): everything updated in the look-back period, plus every order open right now, however old.</li>
      <li><b>Merge.</b> An order that appears in both pulls is counted once. Deleted or unreadable orders are set aside and counted in Data quality.</li>
      <li><b>Classify.</b> Department, kind of work and urgency are read from the category name, for example "M - Plumbing - LEVEL 2" is Maintenance, Plumbing, Level 2. M is read as Maintenance and V as Vendor.</li>
      <li><b>Calculate.</b> Every figure is computed by the code on this computer. No AI computes a number.</li>
      <li><b>Check.</b> Validation rules and control totals run on the same orders.</li>
      <li><b>Show and export.</b> The screen and the PDF are drawn from the same figures.</li>
    </ol>
    <p><b>Read from each order:</b> number, status, priority, type (preventive or reactive), category, location, created, completed and due dates, estimated time, time entries and costs.</p>
    <p><b>Never read:</b> titles, descriptions, names, emails, phone numbers. <b>Kept on this computer:</b> figures in memory until the calculator stops; the hours you type, in one small file; the PDFs you export.</p>
    ${R ? live(`${n0((R.checks.controls.find((c) => c[0] === 'Rows received from MaintainX (two pulls)') || [])[1])} rows received, ${n0((R.checks.controls.find((c) => c[0] === 'Distinct orders analysed') || [])[1])} distinct orders analysed, as of ${esc(R.asOfPacific)}, looking back ${R.windowDays} days.`) : ''}`);

    out += panel('1. The headline figures', `${eq(`Completion rate  = opened in the period and now Done ÷ opened in the period   (cancelled and skipped left out)
Closed in 7 days = done within 7 days ÷ orders opened at least 7 days ago
Open now         = status Open or In progress; On hold is counted apart
Old              = open and created more than ${rules.agedDays} days ago
Days to close    = median of (completed date − created date), calendar days, not hands-on time`)}
      ${H ? live(`completion ${n0(H.done)} ÷ ${n0(H.opened)} = ${pct(H.completionRate)}; closed in 7 days ${pct(H.within7)}; ${n0(H.open)} open (${n0(H.onHold)} on hold), ${n0(H.over30)} old; typical ${n1(H.medianDays)} days.`) : ''}`);

    const example = G && (G.help[0] || G.departments[0]);
    out += panel('2. Needs help, Watch, Keeping up', `${eq(`Sign A: completion below ${Math.round(rules.lowCompletion * 100)}%                      (10 or more orders)
Sign B: ${Math.round(rules.agedShare * 100)}% or more of open orders are old          (5 or more open)
Sign C: closes at least ${rules.slowFactor}× slower than overall, 3+ days   (10 or more closed)
2 or 3 signs = Needs help    1 = Watch    0 = Keeping up`)}
      <p class="small">Used for departments, kinds of work and sites. Change the numbers under Overview settings.</p>
      ${example ? live(`${esc(example.name)}: completion ${pct(example.completion)}, ${n0(example.over30)} of ${n0(example.open)} open are old, ${n1(example.medianDays)} days to close → ${esc(example.verdict)}.`) : ''}`);

    let index = '';
    if (F && F.available) {
      const total = F.indicators.filter((i) => i.score != null).reduce((s, i) => s + i.weight, 0);
      index = `<p class="live"><b>With your figures (${esc(F.latestMonth)}):</b></p>${table([{ h: 'Indicator', f: (i) => i.name }, { h: 'Value', n: 1, f: (i) => pct(i.value) }, { h: 'Score', n: 1, f: (i) => (i.score == null ? '–' : i.score) }, { h: 'Weight', n: 1, f: (i) => pct(i.weight) }, { h: 'Adds', n: 1, f: (i) => (i.score == null ? '–' : n1((i.score * i.weight) / total)) }], F.indicators)}<p class="live">Index = <b>${F.index}</b> → ${esc(F.band)}. ${F.streak} of ${F.triggerMonths} months at ${F.trigger} or more.</p>`;
    }
    out += panel('3. Hiring index (pressure, from history)', `${eq(`For each full month:  S = orders submitted, C = completed, B = open at month end,
                      D = median days to close, N = staff
P  = sustainable orders per person = median of (C ÷ N) in months with 95%+ completion
D0 = median D in those same months

Indicator          Value                    Weight   scores 0      50        100
Completion         C ÷ S                    30%      100%+      90–99%     under 90%
Backlog growth     change in B ÷ last B     25%      0% or less  to 10%     over 10%
Time               D ÷ D0                   20%      to 110%     to 130%    over 130%
Workload           (S ÷ N) ÷ P              15%      to 100%     to 115%    over 115%
Volume growth      last 3 months ÷ prior 3  10%      under 5%    5–15%      over 15%

Index = Σ(score × weight) ÷ Σ weights that could be computed
0–24 maintain · 25–49 monitor · 50–69 assess · 70–84 hire if sustained · 85+ priority assessment
Trigger = index at or above ${F && F.trigger ? F.trigger : 70} for ${F && F.triggerMonths ? F.triggerMonths : 3} months in a row`)}${index}`);

    out += panel('4. Staff needed, from history', `${eq(`d = average orders submitted, last 3 full months
E = open now (not on hold) − typical month-end open count   (never below 0)
Staff needed now  = (d + E ÷ months to clear) ÷ P
Month k ahead     = d × (1 + yearly growth × k ÷ 12) + new sites × orders per site
                    + E ÷ months to clear   (while k is within the clearing months)
Staff needed then = Month k ÷ P`)}
      <p class="small"><b>Read this one carefully.</b> When P comes from history it was worked out from your own staff number, so "staff needed" moves in step with the number you type in, and the index does not depend on it. It measures pressure. For how many people the work takes, use the workload method below.</p>
      ${F && F.available ? live(`(${n0(F.demand)} + ${n0(F.excessBacklog)} ÷ ${F.clearMonths}) ÷ ${n1(F.perFte)} = <b>${n1(F.required)}</b> staff, against ${n1(F.fte)}. P was ${esc(F.perFteSource)}.`) : ''}`);

    out += panel('5. Technicians needed, from hours of work', `${eq(`Hours on orders     = Σ (orders a month of each kind × hands-on hours for that kind)
Work a month        = hours on orders × (1 − contractor share) + preventive + turns + on-call
One technician      = (paid hours − time off) × (1 − travel% − other duties%) ÷ 12
Technicians needed  = work a month ÷ one technician`)}
      <p class="small">Hours per kind of work come from what is typed on the Workload screen, otherwise from time logged in MaintainX (5 or more finished orders). No headcount is shown until 90% of orders have hours. This is the usual method for sizing a facilities team.</p>
      ${W && W.available ? live(W.complete ? `${n0(W.monthlyHours)} hours ÷ ${n1(W.productiveMonth)} = <b>${n1(W.technicians)}</b> technicians; ${pct(W.measuredShare)} of orders on measured hours.` : `hours set for ${pct(W.coverage)} of orders, so no headcount yet (at least ${n1(W.atLeast)} so far).`) : ''}`);

    const Re = R && R.regression;
    out += panel('6. Trends (regression on weekly totals)', `${eq(`Volume    : orders opened    = a + b × week number
Pace      : orders completed = a + b × orders opened that week
Slowdown  : % closed in 7 days = a + b × orders opened that week

b = Σ(x−x̄)(y−ȳ) ÷ Σ(x−x̄)²      a = ȳ − b·x̄      R² = 1 − Σresidual² ÷ Σ(y−ȳ)²
95% range of b = b ± t × standard error      p = test that b is really zero
Forecast = a + b × week, with a 95% prediction range`)}
      <p class="small">An answer is stated only when p is below 0.05. Needs 12 full weeks and a complete pull; unusually quiet start-up weeks are dropped. It shows what moves together, not what causes it.</p>
      ${Re && Re.available ? live(`${n0(Re.weeksUsed)} weeks. ${Re.models.map((m) => `${esc(m.question)} slope ${m.slope}, R² ${m.r2 == null ? '–' : m.r2.toFixed(2)}, p ${m.pBelow ? '&lt;0.001' : m.p.toFixed(3)}`).join('; ')}.`) : ''}`);

    out += panel('7. Data checks and limits', `<p>Each check counts the orders that fail it. Control totals prove every row is accounted for: opened in period = done + open + on hold + cancelled.</p>
      <ul class="plain">
        <li>If one estimated time covers 90% or more of estimates, it is a default and is ignored.</li>
        <li>MaintainX keeps no status history, so time on hold and reopen rate cannot be measured.</li>
        <li>The hiring index uses today's staff number for every past month, and its cut-offs are proposals that have not been validated.</li>
        <li>Unit ratios are conventions, not standards. No published standard specific to shelters or interim housing was found.</li>
        <li>Figures are only as good as what is entered in MaintainX: categories, locations, completion dates and time.</li>
      </ul>`);
    return out;
  }

  // ---------- the PDF / printable report ----------
  // include: which sections to print. Page one always answers the four questions.
  function report(d, include = {}) {
    const { meta = {}, report: R, hiring: F, workload: W } = d, G = R.glance, H = G.headline, V = R.checks, Re = R.regression, HC = R.headcount, rules = G.rules;
    const on = (k) => include[k] !== false;
    let h = `<div class="card good screenonly"><p>${pill('LIVE from MaintainX', 'ok')}</p>${(meta.notes || []).map((t) => `<p class="small warn">${esc(t)}</p>`).join('')}</div>`;
    h += `<h2>At a glance</h2>
      <div class="card info"><table class="answers"><tbody>${G.bottomLine.concat(F && F.available ? [{ q: 'Hiring signal', a: hireLine(F, W) }] : []).map((b) => `<tr><th>${esc(b.q)}</th><td>${esc(b.a)}</td></tr>`).join('')}</tbody></table></div>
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
    if (on('workload') && W && W.available) {
      h += `<h2 class="np">Workload: technicians needed from hours of work</h2>${workVerdict(W)}<h3>The sum</h3>${workSum(W)}<h3>Hours per kind of work</h3>${workStatic(W)}`;
      if (W.ratios) h += `<p class="small">Cross-check for ${n0(W.ratios.units)} units: ${n1(W.ratios.per50)} technicians at 1 per 50, ${n1(W.ratios.per100)} at 1 per 100. Conventions, not standards.</p>`;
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
    // off unless asked for: the equations as an appendix
    if (include.methods === true) h += methods(d).replace(/<article class="panel[^"]*"><h2>/g, '<div class="card"><h3>').replace(/<\/h2>/g, '</h3>').replace(/<\/article>/g, '</div>').replace(/^/, '<h2 class="np">How the numbers are calculated</h2>');
    return h;
  }

  root.MXViews = { esc, pct, n0, n1, pill, overview, hiring, trends, sites, work, quality, workload: workloadView, methods, report };
})(typeof window !== 'undefined' ? window : globalThis);

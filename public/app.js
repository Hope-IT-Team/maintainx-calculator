// The dashboard: navigation, settings, and talking to the local server. Drawing is in views.js.
// Rules: a key is never stored (not in localStorage, not kept after the request). Only view choices and
// assumptions are remembered in this browser, never keys or figures.
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const V = window.MXViews;
  const { esc, pill } = V;
  const TITLES = { methods: 'How it works', workload: 'Workload', overview: 'Overview', hiring: 'Hiring', trends: 'Trends', sites: 'Sites', work: 'Work types', quality: 'Data quality', briefing: 'AI briefing', setup: 'Data & settings' };
  const FIGURES = ['overview', 'hiring', 'workload', 'trends', 'sites', 'work', 'quality', 'methods'];
  const YEAR = ['paidHours', 'timeOffHours', 'travelPct', 'otherPct', 'pmHoursMonth', 'turnsMonth', 'turnHours', 'onCallHoursMonth', 'contractorPct', 'units'];

  let data = null;       // what the server last sent
  let section = 'overview';
  let savedKey = false;  // is a key saved on this computer?

  const status = (msg, err) => { const s = $('#status'); s.textContent = msg || ''; s.className = err ? 'small err' : 'small'; };
  const post = async (path, body) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { res, data: await res.json() };
  };

  // ---------- remembered view choices (never keys, never figures) ----------
  const REMEMBER = ['#win', '#fte', '#prod', '#util', '#s-sort', '#s-status', '#w-sort', '#w-status', '#t-weeks', '#r-completion', '#r-days', '#r-share', '#r-slow', '#size', '#ahead', '#clearm', '#trigger', '#tmonths'];
  function remember() {
    try {
      const out = {};
      for (const id of REMEMBER) out[id] = $(id).value;
      out.include = Object.fromEntries($$('[data-include]').map((c) => [c.dataset.include, c.checked]));
      out.passed = $('#q-passed').checked;
      localStorage.setItem('mxc-view', JSON.stringify(out));
    } catch { /* private window: nothing to remember */ }
  }
  function recall() {
    try {
      const saved = JSON.parse(localStorage.getItem('mxc-view') || '{}');
      for (const id of REMEMBER) if (saved[id] != null) $(id).value = saved[id];
      for (const c of $$('[data-include]')) if (saved.include && typeof saved.include[c.dataset.include] === 'boolean') c.checked = saved.include[c.dataset.include];
      if (saved.passed === false) $('#q-passed').checked = false;
    } catch { /* ignore a damaged note */ }
  }

  // ---------- navigation ----------
  function go(name) {
    section = TITLES[name] ? name : 'overview';
    for (const v of $$('.view')) v.classList.toggle('on', v.dataset.view === section);
    for (const b of $$('#nav button')) { const on = b.dataset.go === section; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    $('#pageTitle').textContent = TITLES[section];
    if (location.hash !== `#${section}`) history.replaceState(null, '', `#${section}`);
    draw();
  }

  // ---------- drawing ----------
  const widths = (el) => el.querySelectorAll('[data-w]').forEach((x) => { x.style.width = `${x.dataset.w}%`; });
  function ui() {
    if (section === 'sites') return { query: $('#s-query').value, status: $('#s-status').value, sort: $('#s-sort').value };
    if (section === 'work') return { dept: $('#w-dept').value, status: $('#w-status').value, sort: $('#w-sort').value };
    if (section === 'quality') return { showPassed: $('#q-passed').checked };
    return {};
  }
  function draw() {
    for (const el of $$('.needs-data')) el.classList.toggle('hidden', !data || ((el.id === 'hiringSettings' || el.id === 'workSettings') && !!data.site));
    if (!FIGURES.includes(section)) return;
    const target = $(`#v-${section}`);
    if (!data && section !== 'methods') { // "How it works" can be read before any pull
      target.innerHTML = '<article class="panel empty"><h2>No data yet</h2><p>Pull your work orders from MaintainX to fill the dashboard.</p><p><button type="button" class="primary" data-go="setup">Connect and pull</button></p></article>';
      return;
    }
    target.innerHTML = V[section](data, ui());
    widths(target);
  }
  function header() {
    if (!data || !data.report) { $('#asof').textContent = 'Not connected yet'; $('#site').disabled = true; $('#pdf').disabled = true; return; }
    const R = data.report;
    $('#asof').innerHTML = `${pill('LIVE', 'ok')} as of ${esc(R.asOfPacific)} (Pacific) &middot; last ${esc(R.windowDays)} days${data.site ? ` &middot; ${esc(data.site)}` : ''}${(data.meta.notes || []).map((n) => ` &middot; <span class="warn">${esc(n)}</span>`).join('')}`;
    $('#site').disabled = false; $('#pdf').disabled = false;
  }
  function options(select, list, selected) {
    select.innerHTML = list.map(([value, label]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');
  }
  // fill the pickers from what came back
  function pickers() {
    const R = data.report, F = data.hiring;
    options($('#site'), [['', 'All sites'], ...(data.sites || []).map((s) => [s, s])], data.site || '');
    const depts = R.regression.departments || [];
    options($('#t-dept'), [['All', 'All departments'], ...depts.map((d) => [d, d])], R.regression.dept);
    const wanted = $('#w-dept').value;
    options($('#w-dept'), [['', 'All departments'], ...R.glance.departments.map((d) => [d.name, d.name])], wanted);
    // the settings boxes always show what actually produced the figures on screen
    const rules = R.glance.rules;
    $('#r-completion').value = String(Math.round(rules.lowCompletion * 100)); $('#r-days').value = String(rules.agedDays); $('#r-share').value = String(Math.round(rules.agedShare * 100)); $('#r-slow').value = String(rules.slowFactor);
    $('#t-weeks').value = String(R.regression.ahead);
    if (F) {
      options($('#dept'), [['All', 'All departments'], ...(F.departments || []).map((d) => [d, d])], F.dept);
      $('#staff').value = String(F.fte);
      $('#perfte').placeholder = F.available ? `${F.autoPerFte} from history` : 'from history';
      $('#growth').placeholder = F.available ? `${F.autoGrowth} from trend` : 'from trend';
      if (F.available) {
        $('#perfte').value = F.perFteSource === 'set by you' ? String(F.perFte) : '';
        $('#growth').value = F.growthPct === F.autoGrowth ? '' : String(F.growthPct);
        $('#newsites').value = String(F.newSites); $('#size').value = F.siteSize; $('#ahead').value = String(F.horizon); $('#clearm').value = String(F.clearMonths);
        $('#trigger').value = String(F.trigger); $('#tmonths').value = String(F.triggerMonths); $('#weighted').checked = !!F.weighted;
      }
    }
  }
  function assumptionBoxes() {
    const A = data.assumptions;
    if (!A) return;
    for (const k of YEAR) $(`#a-${k}`).value = String(A[k]);
    $('#a-includeNoCategory').checked = !!A.includeNoCategory;
  }
  function show(next) { data = next; pickers(); assumptionBoxes(); header(); draw(); }

  // ---------- workload: hours per kind of work and the technician's year ----------
  // starting guesses by kind of work, offered only when asked for and always marked as estimates
  const GUESS = [[/major/, 6], [/hvac|heating|cooling/, 3.5], [/paint|drywall/, 3], [/plumb|applian/, 2.5], [/electric/, 2], [/door|lock|hardware|general|misc|cosmetic|equipment/, 1.5]];
  const guessFor = (name) => { const t = String(name).toLowerCase(); const hit = GUESS.find(([re]) => re.test(t)); return hit ? hit[1] : 1.5; };
  const yearBody = () => ({ ...Object.fromEntries(YEAR.map((k) => [k, $(`#a-${k}`).value])), includeNoCategory: $('#a-includeNoCategory').checked });
  // only the boxes that changed are sent, so hours saved for other departments are left alone
  function hoursChanges() {
    const out = {};
    for (const box of $$('#v-workload input[data-wt]')) {
      const name = box.dataset.wt;
      const tick = $$('#v-workload input[data-wm]').find((c) => c.dataset.wm === name);
      const measured = !!(tick && tick.checked);
      if (box.value !== box.dataset.was || measured !== (box.dataset.measured === '1')) out[name] = box.value === '' ? null : { hours: box.value, measured };
    }
    return out;
  }

  // ---------- pulling and recalculating ----------
  const rulesBody = () => ({ completionPct: $('#r-completion').value, agedDays: $('#r-days').value, agedSharePct: $('#r-share').value, slowFactor: $('#r-slow').value });
  const hiringBody = () => ({ dept: $('#dept').value, fte: $('#staff').value, perFte: $('#perfte').value, growthPct: $('#growth').value, newSites: $('#newsites').value, siteSize: $('#size').value, months: $('#ahead').value, clearMonths: $('#clearm').value, trigger: $('#trigger').value, triggerMonths: $('#tmonths').value, weighted: $('#weighted').checked });

  async function recalc(path, body, done) {
    status('Recalculating...');
    try {
      const { res, data: next } = await post(path, body);
      if (!res.ok) { status(next.error, true); return false; }
      show(next); resetAi(); remember(); status(done || '');
      return true;
    } catch { status('Could not reach the server.', true); return false; }
  }

  async function pull() {
    const keyEl = $('#key');
    const body = { windowDays: Number($('#win').value), fte: Number($('#fte').value), productivePct: Number($('#prod').value), targetUtil: Number($('#util').value), orgId: $('#org').value.trim(), apiKey: keyEl.value.trim() };
    if (!body.apiKey && !savedKey) { go('setup'); status('Paste your MaintainX API key, then press Pull from MaintainX.', true); return; }
    $('#pull').disabled = true; $('#refresh').disabled = true;
    status('Pulling from MaintainX. For a large account this can take a few minutes...');
    try {
      const { res, data: next } = await post('/api/pull', body);
      body.apiKey = undefined;
      if (!res.ok) { if (res.status === 401) keyEl.value = ''; go('setup'); status(next.error || 'The pull failed.', true); }
      else {
        keyEl.value = ''; // gone from the page as soon as the answer arrives
        // note the assumptions remembered in this browser BEFORE showing the defaults, then apply them
        const view = { rules: rulesBody(), forecastWeeks: $('#t-weeks').value };
        const levels = { siteSize: $('#size').value, months: $('#ahead').value, clearMonths: $('#clearm').value, trigger: $('#trigger').value, triggerMonths: $('#tmonths').value };
        show(next); resetAi();
        await recalc('/api/view', view);
        await recalc('/api/hiring', levels);
        if (section === 'setup') go('overview');
        status(`Pulled in ${next.meta.seconds} s.${savedKey ? '' : ' The key has been cleared from this page.'}`);
      }
    } catch { status('Could not reach the server. Is it still running?', true); }
    $('#pull').disabled = false; $('#refresh').disabled = false;
  }

  async function clearAll() {
    $('#key').value = ''; $('#orkey').value = ''; $('#question').value = '';
    data = null; header(); options($('#site'), [['', 'All sites']], ''); draw(); resetAi();
    try { await post('/api/clear', {}); status('Cleared. The figures are gone from this page and from the server.'); }
    catch { status('Cleared this page, but could not reach the server.', true); }
  }

  async function exportPdf() {
    if (!data) return;
    $('#pdf').disabled = true; status('Making the PDF...');
    try {
      const include = Object.fromEntries($$('[data-include]').map((c) => [c.dataset.include, c.checked]));
      const holder = document.createElement('div');
      holder.innerHTML = V.report(data, include);
      widths(holder);
      const answered = !!$('#aiOut .answer'); // the AI draft goes in only if there is one
      const { res, data: out } = await post('/api/export/pdf', { reportHtml: holder.innerHTML, aiHtml: answered ? $('#aiOut').innerHTML : '' });
      status(res.ok ? `PDF saved to ${out.saved}${out.opened ? ' and opened.' : '.'}` : out.error, !res.ok);
    } catch { status('Could not reach the server.', true); }
    $('#pdf').disabled = false;
  }

  // ---------- AI briefing (OpenRouter) ----------
  // Models often answer in light markdown. Escape first, then turn headings, lists and bold into HTML.
  const md = (text) => {
    const out = []; let list = null; const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const close = () => { if (list) out.push(`</${list}>`); list = null; };
    for (const raw of String(text).split('\n')) {
      const l = raw.trim(); const plain = l.replace(/\*\*/g, '').replace(/:$/, '');
      const item = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
      const head = l.match(/^#{1,6}\s+(.*)$/) || (/^(what stands out|who needs help|is it time to hire|what would change the answer|what to check next)$/i.test(plain) ? [l, plain] : null);
      if (item) { const tag = /^\d/.test(l) ? 'ol' : 'ul'; if (list !== tag) { close(); out.push(`<${tag} class="plain">`); list = tag; } out.push(`<li>${inline(item[1])}</li>`); continue; }
      close();
      if (head) out.push(`<h4>${inline(head[1])}</h4>`); else if (l) out.push(`<p>${inline(l)}</p>`);
    }
    close(); return out.join('');
  };
  let models = [], previewId = null, tokens = 0, maxOut = 0, answer = '';
  const EMPTY = '<p class="small">The AI\'s answer will appear here after you press Send.</p>';
  const showOut = (html, text = '') => { answer = text; $('#aiOut').innerHTML = html; $('#aiCopy').classList.toggle('hidden', !text); };
  const aiStatus = (msg, err) => { const s = $('#aiStatus'); s.textContent = msg || ''; s.className = err ? 'small err' : 'small'; };
  function resetPreview() {
    previewId = null; $('#aiSend').disabled = true; $('#sentBox').classList.add('hidden'); $('#sent').textContent = ''; $('#est').textContent = ''; aiStatus('');
  }
  function resetAi() { resetPreview(); showOut(EMPTY); } // new figures: the old answer no longer applies
  function showEstimate() {
    const m = models.find((x) => x.id === $('#model').value);
    $('#est').textContent = previewId && m ? `Worst case about $${((tokens * m.inPerM + maxOut * m.outPerM) / 1e6).toFixed(3)} for this run.` : '';
  }
  function fillModels(selected) {
    const list = models.filter((m) => !$('#zdr').checked || m.zdr);
    options($('#model'), [['', 'Pick a model'], ...list.map((m) => [m.id, `${m.id}  ($${m.inPerM.toFixed(2)} in / $${m.outPerM.toFixed(2)} out per million)`])], list.some((m) => m.id === selected) ? selected : '');
    showEstimate();
  }
  async function loadModels() {
    try {
      const res = await fetch('/api/ai/models'); const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      models = d.models; fillModels(d.defaultModel);
    } catch (e) { options($('#model'), [['', 'Model list unavailable']], ''); aiStatus((e && e.message) || 'Could not load the model list.', true); }
  }
  async function doPreview() {
    resetPreview();
    try {
      const { res, data: d } = await post('/api/ai/preview', { includeSiteNames: $('#names').checked, question: $('#question').value });
      if (!res.ok) { aiStatus(d.error, true); return; }
      previewId = d.previewId; tokens = d.approxTokens; maxOut = d.maxOutputTokens;
      $('#sent').textContent = d.messages.map((m) => `--- ${m.role} ---\n${m.content}`).join('\n\n');
      $('#sentBox').classList.remove('hidden'); $('#sentBox').open = true; $('#aiSend').disabled = false; showEstimate();
      aiStatus('Read it, then press Send. Nothing has left this computer.');
    } catch { aiStatus('Could not reach the server.', true); }
  }
  async function doSend() {
    const keyEl = $('#orkey');
    if (!keyEl.value.trim()) { aiStatus('Paste your OpenRouter key first.', true); return; }
    if (!$('#model').value) { aiStatus('Pick a model first.', true); return; }
    if (!Number($('#cap').value)) $('#cap').value = '0.25'; // a blank limit means the default
    $('#aiSend').disabled = true; $('#aiPreview').disabled = true; aiStatus('Sending. This can take a minute...');
    showOut('<p class="small">Waiting for the model...</p>');
    try {
      const { res, data: d } = await post('/api/ai/run', { previewId, orKey: keyEl.value.trim(), model: $('#model').value, zdr: $('#zdr').checked, maxCostUsd: Number($('#cap').value) });
      if (!res.ok) { if (res.status === 401) keyEl.value = ''; aiStatus(d.error, true); showOut(`<p class="err">No answer: ${esc(d.error)}</p>`); }
      else {
        keyEl.value = '';
        aiStatus('Done. The key has been cleared from this page.');
        const bad = d.check.unverified;
        showOut(`<p>${pill('AI draft: check before relying on it', 'warn')} <span class="small">${esc(d.model)}${d.costUsd == null ? '' : ` &middot; cost $${d.costUsd.toFixed(4)}`}</span></p>
          ${bad.length ? `<p class="warn">Number check: ${bad.length} figure(s) are NOT in the data that was sent: <b>${esc(bad.join(', '))}</b>. Do not quote them.</p>` : `<p class="small">Number check: all ${d.check.checked} figure(s) appear in the data sent. This does not prove they are used correctly.</p>`}
          <div class="answer">${md(d.text)}</div>`, d.text);
      }
    } catch { aiStatus('Could not reach the server.', true); showOut('<p class="err">No answer: could not reach the server.</p>'); }
    $('#aiPreview').disabled = false; $('#aiSend').disabled = !previewId;
  }

  // ---------- wiring ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest ? e.target : null;
    if (!t) return;
    const go_ = t.closest('[data-go]'); if (go_) go(go_.dataset.go);
    const act = t.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'guess-hours') {
      for (const box of $$('#v-workload input[data-wt]')) if (box.value === '' && !/logged/.test(box.placeholder)) box.value = String(guessFor(box.dataset.wt));
      status('Starting guesses filled in as estimates. Adjust them, then press Save hours.');
    }
    if (act.dataset.act === 'save-hours') {
      const hours = hoursChanges();
      if (!Object.keys(hours).length) { status('No hours changed.'); return; }
      recalc('/api/assumptions', { hours }, 'Hours saved.');
    }
  });
  $('#wf').addEventListener('submit', (e) => { e.preventDefault(); recalc('/api/assumptions', yearBody(), 'Saved. Workload recalculated.'); });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  $('#f').addEventListener('submit', (e) => { e.preventDefault(); pull(); });
  $('#refresh').addEventListener('click', pull);
  $('#clear').addEventListener('click', clearAll);
  $('#pdf').addEventListener('click', exportPdf);
  $('#site').addEventListener('change', () => recalc('/api/view', { site: $('#site').value }, $('#site').value ? 'Showing one site. Export PDF makes its report.' : 'Showing all sites.'));
  $('#rules').addEventListener('submit', (e) => { e.preventDefault(); recalc('/api/view', { rules: rulesBody() }, 'Rules applied.'); });
  $('#r-reset').addEventListener('click', () => { $('#r-completion').value = '85'; $('#r-days').value = '30'; $('#r-share').value = '25'; $('#r-slow').value = '2'; recalc('/api/view', { rules: rulesBody() }, 'Default rules applied.'); });
  $('#hf').addEventListener('submit', (e) => { e.preventDefault(); recalc('/api/hiring', hiringBody(), 'Forecast updated.'); });
  $('#reset').addEventListener('click', () => {
    $('#perfte').value = ''; $('#growth').value = ''; $('#newsites').value = '0'; $('#size').value = 'typical'; $('#ahead').value = '6'; $('#clearm').value = '6'; $('#trigger').value = '70'; $('#tmonths').value = '3'; $('#weighted').checked = false;
    recalc('/api/hiring', hiringBody(), 'Back to what the history says.');
  });
  $('#tf').addEventListener('change', () => recalc('/api/view', { trendDept: $('#t-dept').value, forecastWeeks: $('#t-weeks').value }, 'Trend updated.'));
  for (const id of ['#s-query', '#s-status', '#s-sort', '#w-dept', '#w-status', '#w-sort', '#q-passed']) $(id).addEventListener(id === '#s-query' ? 'input' : 'change', () => { remember(); draw(); });
  $('#include').addEventListener('change', remember);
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

  // ---------- start ----------
  (async () => {
    recall();
    loadModels();
    try {
      const k = await (await fetch('/api/key-status')).json();
      savedKey = !!(k && k.saved);
      if (savedKey) $('#key').placeholder = 'A key is saved on this computer. Leave empty to use it.';
    } catch { /* the pull will report a server problem */ }
    try {
      const current = await (await fetch('/api/current')).json(); // a reload keeps what was already pulled
      if (current && current.report) data = current;
    } catch { /* start empty */ }
    if (data) show(data); else header();
    go(location.hash.slice(1) || (data ? 'overview' : 'setup'));
  })();
})();

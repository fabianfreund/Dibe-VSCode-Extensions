// @ts-check
(function () {
  const vscode = acquireVsCodeApi();
  const app = /** @type {HTMLElement} */ (document.getElementById('app'));
  const kept = vscode.getState() || {};
  const ui = {
    platforms: kept.platforms || ['mac', 'win', 'linux'],
    downloads: !!kept.downloads,
    filter: kept.filter || 'all',
    open: new Set(kept.open || []),
    folded: new Set(kept.folded || []),
  };
  /** @type {any} */
  let s = null;
  const save = () => vscode.setState({ platforms: ui.platforms, downloads: ui.downloads, filter: ui.filter, open: [...ui.open], folded: [...ui.folded] });
  const send = (/** @type {any} */ m) => vscode.postMessage(m);

  const esc = (/** @type {any} */ v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
  const icon = (/** @type {string} */ name, cls = '') => `<i class="codicon codicon-${name} ${cls}"></i>`;
  const bytes = (/** @type {number} */ n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(0)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} KB` : `${n} B`);
  const dur = (/** @type {number} */ ms) => {
    const t = Math.max(0, Math.round(ms / 1000));
    return t < 60 ? `${t}s` : t < 3600 ? `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s` : `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m`;
  };
  const ago = (/** @type {string | null} */ iso) => {
    if (!iso) return '';
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 36) return `${h} h ago`;
    const d = Math.round(h / 24);
    return d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString();
  };
  const PLATFORM = /** @type {Record<string,string>} */ ({ mac: 'mac', win: 'Windows', windows: 'Windows', linux: 'Linux' });

  function section(/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ body, actions = '', badge = '') {
    const folded = ui.folded.has(id);
    return `<section class="sec sec-${id} ${folded ? 'folded' : ''}">
      <header class="sec-head"><button class="sec-fold" data-fold="${id}">${icon(folded ? 'chevron-right' : 'chevron-down', 'chev')}<span class="sec-title">${title}</span>${badge}</button><span class="sec-actions">${actions}</span></header>
      ${folded ? '' : `<div class="sec-body">${body}</div>`}
    </section>`;
  }

  function check(/** @type {boolean} */ ok, /** @type {string} */ good, /** @type {string} */ bad, warn = false) {
    return `<li class="${ok ? 'ok' : warn ? 'warn' : 'bad'}">${icon(ok ? 'pass-filled' : warn ? 'warning' : 'error')}<span>${esc(ok ? good : bad)}</span></li>`;
  }

  function published() {
    const r = s.repo;
    return !!(r && s.builds && s.builds.builds.some((/** @type {any} */ b) => b.channel === r.channel && b.version === r.buildVersion && b.status === 'published'));
  }

  function repoSection() {
    const r = s.repo;
    if (!r) return section('repo', 'Checkout', s.repoError ? `<p class="err">${esc(s.repoError)}</p>` : `<p class="muted">${icon('loading', 'codicon-modifier-spin')} Reading…</p>`);
    const channel = r.channel ? `<span class="badge ch-${r.channel}">${esc(r.channel)}</span>` : '<span class="badge bad">no channel</span>';
    const body = `
      <div class="repo-top">
        <div class="branch">${icon('git-branch')}<b>${esc(r.branch)}</b>${channel}</div>
        <div class="version" title="versions.ts">${esc(r.version)}</div>
      </div>
      <div class="kv"><span>Build</span><code class="copy" data-copy="${esc(r.buildVersion)}" title="Copy">${esc(r.buildVersion)}</code></div>
      <div class="kv"><span>Commit</span><span class="ellipsis" title="${esc(r.subject)}"><code>${esc(r.head)}</code> ${esc(r.subject)}</span></div>
      <ul class="checks">
        ${check(!r.dirty.length, 'Working tree clean', `${r.dirty.length} uncommitted change${r.dirty.length > 1 ? 's' : ''}`)}
        ${r.noUpstream ? check(false, '', 'No origin branch') : check(!r.ahead && !r.behind, 'Pushed, as on GitHub', `${r.ahead} ahead, ${r.behind} behind origin`)}
        ${r.release ? check(r.tagged, `Tagged v${r.version}`, `Not tagged v${r.version}`) : ''}
        ${check(r.hasKey, 'Release key found', 'No DIBE_RELEASE_KEY')}
        ${published() ? check(false, '', `${r.buildVersion} is published already`, true) : ''}
      </ul>`;
    return section('repo', 'Checkout', body);
  }

  function shipSection() {
    const r = s.repo;
    const running = s.run && s.run.state === 'running';
    const blocked = !r || s.blockers.length > 0 || running;
    const chips = ['mac', 'win', 'linux'].map((p) => {
      const on = ui.platforms.includes(p);
      return `<button class="chip ${on ? 'on' : ''}" data-platform="${p}" ${running ? 'disabled' : ''}>${icon(on ? 'check' : 'circle-large-outline')}${PLATFORM[p]}</button>`;
    }).join('');
    const release = r && r.release;
    const target = r ? `${esc(r.branch)} ${icon('arrow-right')} ${esc(r.channel || '—')}` : '';
    const body = `
      <div class="field"><label>Systems</label><div class="chips">${chips}</div></div>
      ${release ? `
        <label class="checkbox ${running ? 'disabled' : ''}"><input type="checkbox" data-downloads ${ui.downloads ? 'checked' : ''} ${running ? 'disabled' : ''}><span>itch.io downloads (mac, Windows, Linux)</span></label>
        <p class="hint">${icon('info')}<span>A release also sends itch.io html and the content to <b>latest</b>.</span></p>` : r && r.channel ? `<p class="hint">${icon('info')}<span>The content goes to <b>${esc(r.channel)}</b>; itch.io only at a release.</span></p>` : ''}
      ${s.blockers.length && !running ? `<ul class="blockers">${s.blockers.map((/** @type {string} */ b) => `<li>${icon('circle-slash')}${esc(b)}</li>`).join('')}</ul>` : ''}
      <button class="btn primary wide" data-ship ${blocked || !ui.platforms.length ? 'disabled' : ''}>${icon('rocket')}<span>Ship ${target}</span></button>
      <button class="btn secondary wide" data-terminal ${running ? 'disabled' : ''}>${icon('terminal')}<span>Interactive menu (bump, switch branch)</span></button>`;
    return section('ship', 'Ship', body);
  }

  function runSection() {
    const run = s.run;
    if (!run) return '';
    const now = run.ended || Date.now();
    const stateIcon = { running: icon('loading', 'codicon-modifier-spin'), done: icon('pass-filled', 'ok'), failed: icon('error', 'bad'), cancelled: icon('circle-slash', 'warn') }[run.state];
    const steps = run.steps.map((/** @type {any} */ st, /** @type {number} */ i) => {
      const ic = st.state === 'running' ? icon('loading', 'codicon-modifier-spin') : st.state === 'done' ? icon('check', 'ok') : icon('close', 'bad');
      const last = st.state === 'running' && i === run.steps.length - 1;
      const tail = last && run.tail.length ? `<pre class="tail">${run.tail.map(esc).join('\n')}</pre>` : '';
      return `<li class="step ${st.state}">${ic}<span class="step-title">${esc(st.title)}</span><span class="time">${dur((st.ended || now) - st.began)}</span></li>${tail}`;
    }).join('');
    const waiting = run.state === 'running' && !run.steps.length ? `<li class="step running">${icon('loading', 'codicon-modifier-spin')}<span class="step-title">Checking the branch and the backend…</span></li>` : '';
    const notes = run.notes.filter((/** @type {string} */ n) => !n.startsWith('Shipped ') && !n.startsWith('Failed: '));
    const body = `
      <div class="run-head">${stateIcon}<div class="run-what"><b>${esc(run.branch)}</b> · ${esc(run.options.platforms.map((/** @type {string} */ p) => PLATFORM[p]).join(', '))}${run.options.downloads ? ' · downloads' : ''}<code class="muted small">${esc(run.version)}</code></div><span class="time">${dur(now - run.began)}</span></div>
      <ul class="steps">${steps}${waiting}</ul>
      ${notes.length ? `<ul class="notes">${notes.map((/** @type {string} */ n) => `<li>${icon('info')}${esc(n)}</li>`).join('')}</ul>` : ''}
      ${run.summary ? `<p class="summary ${run.state}">${esc(run.summary)}</p>` : ''}
      <div class="row">
        ${run.state === 'running' ? `<button class="btn danger" data-cancel>${icon('debug-stop')}<span>Stop</span></button>` : ''}
        <button class="btn secondary" data-log>${icon('output')}<span>Full log</span></button>
      </div>`;
    const badge = run.state === 'running' ? `<span class="count">${run.steps.length}</span>` : '';
    return section('run', run.state === 'running' ? 'Shipping' : 'Last ship', body, '', badge);
  }

  function buildRow(/** @type {any} */ b) {
    const open = ui.open.has(b.id);
    const r = s.repo;
    const current = r && b.channel === r.channel && b.version === r.buildVersion;
    const order = ['mac', 'windows', 'win', 'linux'];
    const SHORT = /** @type {Record<string,string>} */ ({ mac: 'mac', windows: 'win', win: 'win', linux: 'linux' });
    const plats = b.platforms.length ? `<span class="plat">${[...b.platforms].sort((x, y) => order.indexOf(x) - order.indexOf(y)).map((/** @type {string} */ p) => esc(SHORT[p] || p)).join(' · ')}</span>` : '';
    const notes = (b.notes || '').split('\n').map((/** @type {string} */ l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
    const detail = open ? `
      <div class="detail"><div class="detail-meta">
        <div class="kv"><span>Created</span><span>${esc(new Date(b.createdAt).toLocaleString())}</span></div>
        ${b.publishedAt ? `<div class="kv"><span>Published</span><span>${esc(new Date(b.publishedAt).toLocaleString())}</span></div>` : ''}
        <div class="kv"><span>Rollout</span><span>${b.rolloutPercent} %${b.pinned ? ' · pinned' : ''}</span></div>
        ${b.files.length ? `<table class="files"><tbody>${b.files.filter((/** @type {any} */ f) => !/\.blockmap$|\.yml$/.test(f.fileName)).map((/** @type {any} */ f) => `
          <tr><td title="${esc(f.fileName)}">${esc(PLATFORM[f.platform] || f.platform)} <span class="muted">${esc(f.arch)}</span></td><td class="num">${bytes(f.sizeBytes)}</td><td class="num">${icon('cloud-download')} ${f.downloadCount}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="row"><button class="btn secondary small" data-copy="${esc(b.version)}">${icon('copy')}<span>Copy version</span></button></div>
        </div>
        ${notes.length ? `<div class="detail-notes"><div class="notes-title">Notes</div><ul class="build-notes">${notes.map((/** @type {string} */ n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
      </div>` : '';
    const when = b.publishedAt || b.createdAt;
    return `<li class="build ${open ? 'open' : ''} ${current ? 'current' : ''}">
      <div class="build-row" data-toggle="${esc(b.id)}">
        ${icon(open ? 'chevron-down' : 'chevron-right', 'chev')}
        <span class="c-ver"><code class="ver" title="${esc(b.version)}">${esc(b.version)}</code>${current ? `<span class="badge here" title="This commit">${icon('target')}HEAD</span>` : ''}</span>
        <span class="c-status"><span class="badge st-${esc(b.status)}">${esc(b.status)}</span></span>
        <span class="c-channel"><span class="badge ch-${esc(b.channel)}">${esc(b.channel)}</span></span>
        <span class="c-plat">${plats}</span>
        <span class="c-size muted">${b.totalBytes ? bytes(b.totalBytes) : '—'}</span>
        <span class="c-dl muted">${icon('cloud-download')} ${b.downloads}</span>
        <span class="c-when muted" title="${esc(new Date(when).toLocaleString())}">${esc(ago(when))}</span>
      </div>${detail}</li>`;
  }

  function buildsSection() {
    const data = s.builds;
    const refresh = `<button class="icon-btn" data-refresh-builds title="Refresh">${icon(s.buildsLoading ? 'loading' : 'refresh', s.buildsLoading ? 'codicon-modifier-spin' : '')}</button>`;
    if (!data) {
      const body = s.buildsError ? `<p class="err">${icon('error')} ${esc(s.buildsError)}</p>` : `<p class="muted">${icon('loading', 'codicon-modifier-spin')} Asking the backend…</p>`;
      return section('builds', 'Builds', body, refresh);
    }
    const channels = data.channels.length ? data.channels.map((/** @type {any} */ c) => c.name) : [...new Set(data.builds.map((/** @type {any} */ b) => b.channel))];
    const tabs = ['all', ...channels].map((c) => {
      const n = data.builds.filter((/** @type {any} */ b) => c === 'all' || b.channel === c).length;
      return `<button class="tab ${ui.filter === c ? 'on' : ''}" data-filter="${esc(c)}">${esc(c)}<span class="count">${n}</span></button>`;
    }).join('');
    const list = ui.filter === 'all' ? data.builds.slice(0, s.limit || 25) : data.builds.filter((/** @type {any} */ b) => b.channel === ui.filter);
    const heads = data.heads.map((/** @type {any} */ b) => `
      <div class="head-card ch-${esc(b.channel)}"><div class="head-ch">${esc(b.channel)}</div><code title="${esc(b.version)}">${esc(b.version)}</code><div class="muted small">${esc(ago(b.publishedAt))} · ${icon('cloud-download')} ${b.downloads}</div></div>`).join('');
    const body = `
      ${heads ? `<div class="heads">${heads}</div>` : ''}
      <div class="tabs">${tabs}</div>
      ${s.buildsError ? `<p class="err">${icon('warning')} ${esc(s.buildsError)}</p>` : ''}
      ${list.length ? `<div class="build-cols"><span></span><span>Version</span><span>Status</span><span>Channel</span><span>Systems</span><span>Size</span><span>Downloads</span><span>Published</span></div><ul class="builds">${list.map(buildRow).join('')}</ul>` : '<p class="muted">No builds on this channel.</p>'}
      <div class="foot">
        <span class="muted small" title="${esc(s.repo ? s.repo.endpoint : '')}">${icon('cloud')} ${s.buildsAt ? `read ${esc(ago(new Date(s.buildsAt).toISOString()))}` : ''}</span>
        <button class="link" data-copy="${esc(data.feedUrl)}" title="${esc(data.feedUrl)}">${icon('link')} Copy update feed</button>
      </div>`;
    return section('builds', 'Builds', body, refresh);
  }

  function header() {
    const r = s.repo;
    const run = s.run && s.run.state === 'running';
    return `<header class="top">
      <div class="top-title">${icon('rocket')}<h1>Ship</h1><span class="muted">${esc(s.project || '')}</span>
        ${r ? `<span class="top-sep"></span>${icon('git-branch')}<span>${esc(r.branch)}</span><code class="muted">${esc(r.version)}</code>` : ''}
        ${run ? `<span class="badge running">${icon('loading', 'codicon-modifier-spin')}shipping</span>` : ''}</div>
      <div class="top-actions">
        <button class="icon-btn" data-terminal title="Interactive menu in a terminal">${icon('terminal')}</button>
        <button class="icon-btn" data-log title="Full log">${icon('output')}</button>
        <button class="icon-btn" data-popout title="Open in its own window">${icon('multiple-windows')}</button>
        <button class="icon-btn" data-refresh-builds title="Refresh">${icon('refresh')}</button>
      </div>
    </header>`;
  }

  function render() {
    if (!s) { app.innerHTML = `<p class="muted pad">${icon('loading', 'codicon-modifier-spin')} Loading…</p>`; return; }
    const y = window.scrollY;
    const tails = [...document.querySelectorAll('.tail')].map((el) => el.scrollTop >= el.scrollHeight - el.clientHeight - 4);
    app.innerHTML = `${header()}<main class="grid"><div class="col-left">${repoSection()}${shipSection()}${runSection()}</div><div class="col-right">${buildsSection()}</div></main>`;
    document.querySelectorAll('.tail').forEach((el, i) => { if (tails[i] !== false) el.scrollTop = el.scrollHeight; });
    window.scrollTo(0, y);
  }

  app.addEventListener('click', (e) => {
    const el = /** @type {HTMLElement | null} */ ((/** @type {HTMLElement} */ (e.target)).closest('[data-fold],[data-platform],[data-ship],[data-terminal],[data-cancel],[data-log],[data-copy],[data-toggle],[data-filter],[data-refresh-builds],[data-popout]'));
    if (!el || /** @type {HTMLButtonElement} */ (el).disabled) return;
    const d = el.dataset;
    if (d.fold) { ui.folded.has(d.fold) ? ui.folded.delete(d.fold) : ui.folded.add(d.fold); }
    else if (d.platform) { ui.platforms = ui.platforms.includes(d.platform) ? ui.platforms.filter((p) => p !== d.platform) : ['mac', 'win', 'linux'].filter((p) => p === d.platform || ui.platforms.includes(p)); }
    else if (d.ship !== undefined) send({ type: 'ship', options: { platforms: ui.platforms, downloads: !!(s.repo && s.repo.release && ui.downloads) } });
    else if (d.terminal !== undefined) send({ type: 'terminal' });
    else if (d.cancel !== undefined) send({ type: 'cancel' });
    else if (d.log !== undefined) send({ type: 'log' });
    else if (d.popout !== undefined) { send({ type: 'popout' }); return; }
    else if (d.copy) { e.stopPropagation(); send({ type: 'copy', text: d.copy }); return; }
    else if (d.toggle) { ui.open.has(d.toggle) ? ui.open.delete(d.toggle) : ui.open.add(d.toggle); }
    else if (d.filter) ui.filter = d.filter;
    else if (d.refreshBuilds !== undefined) send({ type: 'refresh' });
    save();
    render();
  });
  app.addEventListener('change', (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (el.dataset.downloads !== undefined) { ui.downloads = el.checked; save(); }
  });

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'state') { s = e.data; render(); }
  });
  // The clocks of a running ship and the "ago" times.
  setInterval(() => { if (s && s.run && s.run.state === 'running') render(); }, 1000);
  setInterval(() => { if (s) render(); }, 60000);
  render();
  send({ type: 'ready' });
})();

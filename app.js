(() => {
  'use strict';
  const ORDER = ['opencode', 'doubao', 'workbuddy'];
  const STATUS_TEXT = { idle: '待命', queued: '排队中', running: '进行中', done: '已完成', error: '出错', skipped: '未启用' };
  const DEFAULT_RUN_TEXT = '还没有派发任务 —— 在上面输入一句话，已勾选的成员会同时开始。';
  const APP_LINKS = {
    opencode: 'https://opencode.ai/desktop',
    doubao: 'https://www.doubao.com/work',
    workbuddy: 'https://www.workbuddy.cn/download',
  };
  const CHECK_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const FILE_SVG = '<svg class="file-ic" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5"></path><path d="M9 13h6M9 17h4"></path></svg>';
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>';
  const EMPTY_SVG = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4"></path><path d="M6.3 6.3l2.2 2.2M15.5 15.5l2.2 2.2M17.7 6.3l-2.2 2.2M8.5 15.5l-2.2 2.2"></path></svg>';

  const $ = (sel, root = document) => root.querySelector(sel);
  const HUB_HEADER = { 'X-Hub-Request': '1' };
  /** 所有本地接口请求统一带来源标记头（GET /api/events 由 EventSource 发起，改用 Origin/Sec-Fetch-Site 校验） */
  function apiFetch(url, opts = {}) {
    return fetch(url, { cache: 'no-store', ...opts, headers: { ...HUB_HEADER, ...(opts.headers || {}) } });
  }
  const state = {
    meta: {}, order: ORDER, apps: null, run: null, models: null, sending: false,
    selected: loadSelected(), autoDisabled: loadAutoDisabled(), showDetails: loadShowDetails(),
    refreshingApps: false, cards: {}, serverInfo: null, esWasDown: false,
  };
  const els = {};

  function loadSelected() {
    try {
      const v = JSON.parse(localStorage.getItem('sanrenxing.selected') || '{}');
      return { opencode: v.opencode !== false, doubao: v.doubao !== false, workbuddy: v.workbuddy !== false };
    } catch { return { opencode: true, doubao: true, workbuddy: true }; }
  }
  function saveSelected() { try { localStorage.setItem('sanrenxing.selected', JSON.stringify(state.selected)); } catch {} }
  function loadAutoDisabled() {
    try {
      const v = JSON.parse(localStorage.getItem('sanrenxing.autoDisabled') || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch { return {}; }
  }
  function saveAutoDisabled() { try { localStorage.setItem('sanrenxing.autoDisabled', JSON.stringify(state.autoDisabled)); } catch {} }
  function loadShowDetails() { try { return localStorage.getItem('sanrenxing.details') === '1'; } catch { return false; } }
  function saveShowDetails() { try { localStorage.setItem('sanrenxing.details', state.showDetails ? '1' : '0'); } catch {} }

  function toast(msg) {
    const t = els.toast; if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function fmtElapsed(ms) {
    const s = Math.max(0, ms) / 1000;
    return s < 10 ? s.toFixed(1) + 's' : Math.round(s) + 's';
  }

  // ---------- 轻量 Markdown 渲染（只生成 DOM 节点，不拼接 HTML，避免注入） ----------
  const INLINE_RE = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g;
  function renderInline(parent, text) {
    INLINE_RE.lastIndex = 0;
    let last = 0, m;
    while ((m = INLINE_RE.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('**')) {
        const st = document.createElement('strong'); st.textContent = tok.slice(2, -2); parent.appendChild(st);
      } else {
        const cd = document.createElement('code'); cd.textContent = tok.slice(1, -1); parent.appendChild(cd);
      }
      last = m.index + tok.length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }
  function renderRich(container, text) {
    container.innerHTML = '';
    const frag = document.createDocumentFragment();
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let prevBlank = false;
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      if (!line.trim()) {
        if (!prevBlank) { const gap = document.createElement('div'); gap.className = 'md-gap'; frag.appendChild(gap); }
        prevBlank = true;
        continue;
      }
      prevBlank = false;
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
      const num = line.match(/^\s*(\d+)[.、)]\s+(.*)$/);
      if (bullet || num) {
        const row = document.createElement('div'); row.className = 'md-li';
        const b = document.createElement('span'); b.className = 'md-bullet';
        b.textContent = bullet ? '•' : num[1] + '.';
        const body = document.createElement('span'); body.className = 'md-li-body';
        renderInline(body, bullet ? bullet[1] : num[2]);
        row.appendChild(b); row.appendChild(body); frag.appendChild(row);
        continue;
      }
      const hHash = line.match(/^#{1,4}\s+(.*)$/);
      const hBracket = line.match(/^(【[^】]{1,32}】)$/);
      const hBold = line.match(/^\*\*([^*]{1,30})\*\*[：:]?$/);
      if (hHash || hBracket || hBold) {
        const h = document.createElement('div'); h.className = 'md-h';
        if (hBold) h.textContent = hBold[1]; else renderInline(h, hHash ? hHash[1] : hBracket[1]);
        frag.appendChild(h); continue;
      }
      const p = document.createElement('div'); p.className = 'md-p';
      renderInline(p, line); frag.appendChild(p);
    }
    container.appendChild(frag);
  }

  // ---------- 本机应用信息与依赖引导 ----------
  function appInfo(id) {
    const apps = state.apps;
    if (!apps) return { installed: true, ready: false, dot: 'off', status: '检测中…' };
    if (id === 'opencode') {
      const a = apps.opencode || {};
      if (a.ready) return { installed: true, ready: true, dot: 'ok', status: '已就绪 · 免费模型' };
      return { installed: false, ready: false, dot: 'err', status: '未检测到 OpenCode CLI', link: APP_LINKS.opencode };
    }
    const a = apps[id] || {};
    if (a.exeFound === false) return { installed: false, ready: false, dot: 'err', status: '未安装', link: APP_LINKS[id] };
    if (a.ready) return { installed: true, ready: true, dot: 'ok', status: id === 'doubao' ? '已连接 · 派发会消耗额度' : '已连接 · 免费模型' };
    if (a.process) return { installed: true, ready: false, needsRestart: true, dot: 'warn', status: '需从系统托盘完全退出后重试' };
    if (a.cdp) return { installed: true, ready: false, dot: 'warn', status: '正在加载页面…' };
    return { installed: true, ready: false, dot: 'off', status: '待命中 · 首次派发自动启动' };
  }

  function syncSelectionWithApps() {
    if (!state.apps) return false;
    let changed = false;
    for (const id of ORDER) {
      const info = appInfo(id);
      if (!info.installed) {
        if (state.selected[id] !== false) { state.selected[id] = false; changed = true; }
        if (!state.autoDisabled[id]) { state.autoDisabled[id] = true; changed = true; }
      } else if (state.autoDisabled[id]) {
        delete state.autoDisabled[id];
        state.selected[id] = true;
        changed = true;
      }
    }
    if (changed) { saveSelected(); saveAutoDisabled(); }
    return changed;
  }

  function setRecheckBusy(busy) {
    if (els.recheckBtn) {
      els.recheckBtn.disabled = busy;
      els.recheckBtn.textContent = busy ? '检测中…' : '重新检测';
    }
    const bb = els.setupBanner && els.setupBanner.querySelector('#bannerRecheckBtn');
    if (bb) { bb.disabled = busy; bb.textContent = busy ? '检测中…' : '重新检测'; }
  }

  // ---------- 渲染：应用状态、依赖提示 ----------
  function renderApps() {
    if (syncSelectionWithApps()) {
      buildToggles();
      updateDispatchUI();
    }
    const apps = state.apps;
    if (!apps) {
      if (els.appStatusText) els.appStatusText.textContent = '正在检测应用…';
      return;
    }
    const infos = {};
    for (const id of ORDER) infos[id] = appInfo(id);
    const installed = ORDER.filter((id) => infos[id].installed);
    const missing = ORDER.filter((id) => !infos[id].installed);
    const restart = ORDER.filter((id) => infos[id].needsRestart);
    const readyCount = ORDER.filter((id) => infos[id].ready).length;

    let summaryText, summaryDot;
    if (!missing.length && !restart.length) {
      summaryText = readyCount === 3 ? '3 / 3 应用就绪' : '3 / 3 应用已安装';
      summaryDot = 'ok';
    } else if (!missing.length) {
      summaryText = '3 / 3 已安装 · ' + restart.length + ' 个需重启';
      summaryDot = 'warn';
    } else {
      summaryText = installed.length + ' / 3 可用 · ' + missing.length + ' 个未安装';
      summaryDot = installed.length ? 'warn' : 'err';
    }
    els.appStatusText.textContent = summaryText;
    els.appStatusDot.className = 'dot ' + summaryDot;

    els.appStatusList.innerHTML = '';
    for (const id of ORDER) {
      const inf = infos[id];
      const row = document.createElement('div'); row.className = 'status-row';
      const dot = document.createElement('span'); dot.className = 'dot ' + inf.dot; row.appendChild(dot);
      const main = document.createElement('div'); main.className = 'status-row-main';
      const b = document.createElement('b'); b.textContent = state.meta[id] ? state.meta[id].name : id; main.appendChild(b);
      const sp = document.createElement('span'); sp.textContent = inf.status; main.appendChild(sp);
      row.appendChild(main);
      if (inf.link) {
        const a = document.createElement('a'); a.className = 'mini-link'; a.href = inf.link; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = '去安装 ↗'; row.appendChild(a);
      } else {
        const tag = document.createElement('span');
        if (inf.ready && id === 'doubao') { tag.className = 'status-tag paid'; tag.textContent = '消耗额度'; }
        else if (inf.ready) { tag.className = 'status-tag ok'; tag.textContent = '免费可用'; }
        else if (inf.needsRestart) { tag.className = 'status-tag paid'; tag.textContent = '需重启'; }
        else { tag.className = 'status-tag off'; tag.textContent = '待命'; }
        row.appendChild(tag);
      }
      els.appStatusList.appendChild(row);
    }
    renderSetupBanner(infos, missing, restart, installed);
  }

  function renderSetupBanner(infos, missing, restart, installed) {
    const wrap = els.setupBanner;
    wrap.innerHTML = '';
    if (!missing.length && !restart.length) { wrap.hidden = true; return; }
    const main = document.createElement('div'); main.className = 'setup-main';
    const h = document.createElement('strong');
    const p = document.createElement('p');
    if (missing.length) {
      h.textContent = '还差 ' + missing.length + ' 个应用：' + missing.map((id) => (state.meta[id] ? state.meta[id].name : id)).join('、');
      if (installed.length) {
        p.textContent = '不用等全部装齐：已自动只勾选可用的 ' + installed.length + ' 位成员，现在就能开工；装齐后体验完整并行。'
          + (restart.length ? '另外「' + restart.map((id) => (state.meta[id] ? state.meta[id].name : id)).join('、') + '」需从系统托盘完全退出后重试。' : '');
      } else {
        p.textContent = '至少安装并登录一个应用即可开始；已安装的应用会自动识别，无需手动找路径。';
      }
      main.appendChild(h); main.appendChild(p);
      const links = document.createElement('div'); links.className = 'setup-links';
      for (const id of missing) {
        const a = document.createElement('a'); a.href = APP_LINKS[id]; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = '下载 ' + (state.meta[id] ? state.meta[id].name : id) + ' ↗';
        links.appendChild(a);
      }
      main.appendChild(links);
    } else {
      const names = restart.map((id) => (state.meta[id] ? state.meta[id].name : id)).join('、');
      h.textContent = '「' + names + '」需要重启后连接';
      p.textContent = '请从系统托盘完全退出这些应用，然后点击「重新检测」，或直接重新派发（协同台会自动带参数启动它们）。';
      main.appendChild(h); main.appendChild(p);
    }
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'mini-btn'; btn.id = 'bannerRecheckBtn'; btn.textContent = '重新检测';
    wrap.appendChild(main); wrap.appendChild(btn);
    wrap.hidden = false;
  }

  async function refreshApps(force = false) {
    if (state.refreshingApps) return;
    state.refreshingApps = true;
    if (force) setRecheckBusy(true);
    try {
      const r = await apiFetch('/api/apps' + (force ? '?force=1' : ''));
      const d = await r.json();
      if (d && d.apps) {
        state.apps = d.apps;
        renderApps();
        renderRun();
      }
    } catch {} finally {
      state.refreshingApps = false;
      if (force) setRecheckBusy(false);
    }
  }

  // ---------- 构建界面 ----------
  function buildToggles() {
    const wrap = els.agentToggles; wrap.innerHTML = '';
    for (const id of ORDER) {
      const m = state.meta[id]; if (!m) continue;
      const inf = appInfo(id);
      const usable = inf.installed;
      const label = document.createElement('label');
      label.className = 'toggle-chip'; label.dataset.agent = id; label.style.setProperty('--accent', m.accent);
      label.classList.toggle('is-unavailable', !usable);
      label.innerHTML = '<input type="checkbox"><span class="check">' + CHECK_SVG + '</span><span class="dot"></span><span class="t-name"></span><span class="t-note"></span>';
      const input = $('input', label);
      input.checked = usable && state.selected[id] !== false;
      label.title = usable ? '取消勾选后，本次派发完全不调用「' + m.name + '」，也不会消耗额度' : '未检测到该应用：点击右上角状态可查看下载方式，安装后会自动启用';
      input.addEventListener('change', () => {
        if (!usable) { input.checked = false; return; }
        state.selected[id] = input.checked;
        if (state.autoDisabled[id]) { delete state.autoDisabled[id]; saveAutoDisabled(); }
        saveSelected();
        if (!state.run) renderCards();
        updateDispatchUI();
      });
      $('.t-name', label).textContent = m.name;
      const note = $('.t-note', label);
      if (!usable) { note.textContent = '未安装'; note.classList.add('missing'); }
      else {
        note.textContent = id === 'doubao' ? '消耗 AI 额度' : id === 'workbuddy' ? '免费模型' : '免费 $0';
        if (id === 'doubao') note.classList.add('paid');
      }
      wrap.appendChild(label);
    }
  }

  function buildCards() {
    els.cards.innerHTML = '';
    for (const id of ORDER) {
      const m = state.meta[id]; if (!m) continue;
      const card = document.createElement('article');
      card.className = 'agent-card'; card.dataset.id = id; card.dataset.status = 'idle';
      card.style.setProperty('--accent', m.accent); card.style.setProperty('--soft', m.soft);
      card.innerHTML = `
        <div class="card-top">
          <div class="avatar${id === 'opencode' ? ' icon' : ''}"></div>
          <div class="agent-title">
            <div class="name-row"><h3></h3><span class="cost-pill"></span></div>
            <p class="role"></p>
          </div>
          <div class="status-badge" data-role="status"></div>
        </div>
        <div class="card-body">
          <div class="activity" data-role="activity" hidden></div>
          <div class="tools" data-role="tools" hidden></div>
          <div class="output" data-role="output"></div>
          <div class="files" data-role="files" hidden></div>
        </div>
        <div class="card-foot">
          <span class="foot-note" data-role="note"></span>
          <button class="ghost-btn" type="button" data-copy="${id}" disabled>复制</button>
        </div>`;
      $('.avatar', card).textContent = m.icon;
      $('.name-row h3', card).textContent = m.name;
      const pill = $('.cost-pill', card);
      pill.textContent = m.cost; pill.classList.add(m.tone === 'paid' ? 'paid' : 'free');
      $('.role', card).textContent = m.role;
      els.cards.appendChild(card);
      state.cards[id] = card;
    }
  }

  // ---------- 渲染：三张卡片 ----------
  function renderCards() {
    const run = state.run;
    for (const id of ORDER) {
      const card = state.cards[id]; if (!card) continue;
      const m = state.meta[id];
      const a = run && run.agents ? run.agents[id] : null;
      const usable = appInfo(id).installed;
      let status, phase, text = '', error = null, tools = [], files = [], elapsedText = '', costNote = '';
      if (!a) {
        status = !usable || state.selected[id] === false ? 'skipped' : 'idle';
        phase = status === 'skipped' ? (!usable ? '未安装此应用' : '本次未启用') : '等待派发';
        costNote = status === 'skipped' ? (!usable ? '未安装，未调用，不消耗额度' : '未调用，不消耗额度') : (id === 'doubao' ? '勾选并派发后才会调用（消耗额度）' : m.idleHint);
      } else if (!a.enabled) {
        status = 'skipped'; phase = '本次未启用'; costNote = '未调用，不消耗额度';
      } else {
        status = a.status || 'idle'; phase = a.phase || ''; text = a.text || ''; error = a.error || null;
        tools = Array.isArray(a.tools) ? a.tools : []; files = Array.isArray(a.files) ? a.files : [];
        costNote = a.costNote || '';
        if (a.status === 'running' && a.startedAt) elapsedText = fmtElapsed(Date.now() - a.startedAt);
        else if (a.elapsedMs) elapsedText = (a.status === 'done' || a.status === 'error') ? '用时 ' + fmtElapsed(a.elapsedMs) : '';
      }
      card.dataset.status = status;

      const badge = $('[data-role=status]', card);
      badge.className = 'status-badge ' + status;
      badge.innerHTML = '';
      if (status === 'running' || status === 'queued') { const d = document.createElement('span'); d.className = 'sdot'; badge.appendChild(d); }
      badge.appendChild(document.createTextNode(STATUS_TEXT[status] || status));

      const act = $('[data-role=activity]', card);
      const inProgress = status === 'running' || status === 'queued';
      const showAct = inProgress || (state.showDetails && (status === 'done' || status === 'error'));
      act.hidden = !showAct;
      if (showAct) {
        act.className = 'activity ' + status;
        const icon = status === 'running' ? '<span class="spinner"></span>' : status === 'done' ? '✓' : status === 'error' ? '!' : '⋯';
        act.innerHTML = '<span class="act-icon">' + icon + '</span><span class="act-phase"></span><span class="act-elapsed" data-role="elapsed"></span>';
        $('.act-phase', act).textContent = phase || STATUS_TEXT[status];
        $('[data-role=elapsed]', act).textContent = elapsedText;
      }

      const toolsEl = $('[data-role=tools]', card);
      const toolList = tools.slice(-5);
      const showTools = state.showDetails && toolList.length > 0;
      toolsEl.hidden = !showTools;
      if (showTools) {
        toolsEl.innerHTML = '';
        for (const t of toolList) {
          const chip = document.createElement('span'); chip.className = 'tool-chip ' + (t.status || '');
          const dot = document.createElement('span'); dot.className = 'tdot'; chip.appendChild(dot);
          const label = document.createElement('span');
          label.textContent = (t.status === 'failed' ? '失败：' : '') + (t.title || '工具调用');
          chip.appendChild(label); toolsEl.appendChild(chip);
        }
      } else if (toolsEl.firstChild) {
        toolsEl.innerHTML = '';
      }

      const out = $('[data-role=output]', card);
      let mode;
      if (status === 'idle') mode = 'idle';
      else if (status === 'skipped') mode = 'skipped';
      else if (status === 'queued') mode = 'queued';
      else if (status === 'running') mode = text ? 'text' : 'waiting';
      else if (status === 'done') mode = 'text';
      else mode = 'error';
      const sig = JSON.stringify([mode, text, error, m.name, status === 'skipped' ? usable : null]);
      if (out.dataset.sig !== sig) {
        const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 48;
        out.dataset.sig = sig;
        out.innerHTML = '';
        if (mode === 'idle' || mode === 'skipped') {
          const box = document.createElement('div'); box.className = 'empty-state';
          box.innerHTML = '<div class="empty-icon">' + EMPTY_SVG + '</div><div class="empty-title"></div><div class="empty-sub"></div>';
          $('.empty-title', box).textContent = mode === 'skipped' ? (a ? '本次未启用' : (usable ? '已取消勾选' : '未安装')) : '等待派发';
          $('.empty-sub', box).textContent = mode === 'skipped'
            ? (a ? '未调用「' + m.name + '」，不会消耗额度。' : (usable ? '勾选后即可在下次派发时调用。' : '装好后点右上角「重新检测」即可自动启用。'))
            : m.desc;
          out.appendChild(box);
        } else if (mode === 'queued' || mode === 'waiting') {
          const box = document.createElement('div'); box.className = 'empty-state';
          box.innerHTML = '<div class="empty-icon">' + EMPTY_SVG + '</div><div class="empty-title"><span class="typing"><i></i><i></i><i></i></span> <span data-t></span></div><div class="empty-sub"></div>';
          $('[data-t]', box).textContent = mode === 'queued' ? '排队等待中' : '正在处理';
          $('.empty-sub', box).textContent = mode === 'queued' ? '马上开始，结果会实时出现在这里。' : '思考中，结果会实时出现在这里…';
          out.appendChild(box);
        } else {
          if (error && mode === 'error') {
            const eb = document.createElement('div'); eb.className = 'error-box';
            eb.textContent = '⚠ 执行出错：' + error + (text ? '\n（以下是已收到的部分内容）' : '');
            out.appendChild(eb);
          }
          if (text) renderRich(out, text);
          if (!text && !error) { const tx = document.createElement('div'); tx.className = 'md-p'; tx.textContent = '（无文字内容）'; out.appendChild(tx); }
          if (status === 'running' && nearBottom) out.scrollTop = out.scrollHeight;
        }
      }

      const filesEl = $('[data-role=files]', card);
      const fsig = files.map((f) => f.path + ':' + f.size).join('|');
      if (filesEl.dataset.sig !== fsig) {
        filesEl.dataset.sig = fsig; filesEl.hidden = files.length === 0; filesEl.innerHTML = '';
        for (const f of files) {
          const chip = document.createElement('div'); chip.className = 'file-chip';
          chip.innerHTML = FILE_SVG;
          const link = document.createElement('a'); link.className = 'file-link';
          link.href = '/api/file?path=' + encodeURIComponent(f.path); link.target = '_blank'; link.rel = 'noopener';
          link.title = '打开：' + f.path + '（' + fmtSize(f.size) + '）'; link.textContent = f.name;
          const size = document.createElement('span'); size.className = 'file-size'; size.textContent = fmtSize(f.size);
          const rev = document.createElement('button'); rev.type = 'button'; rev.className = 'reveal-btn';
          rev.dataset.reveal = f.path; rev.title = '在文件夹中显示'; rev.setAttribute('aria-label', '在文件夹中显示'); rev.innerHTML = FOLDER_SVG;
          chip.appendChild(link); chip.appendChild(size); chip.appendChild(rev);
          filesEl.appendChild(chip);
        }
      }

      const copyBtn = $('[data-copy]', card);
      copyBtn.disabled = !(text && (status === 'done' || status === 'running' || status === 'error'));
      const foot = $('.card-foot', card);
      const note = $('[data-role=note]', card);
      const showNote = !!state.showDetails && !!costNote;
      note.hidden = !showNote;
      note.textContent = showNote ? costNote : '';
      note.title = showNote ? costNote : '';
      copyBtn.hidden = !state.showDetails && copyBtn.disabled;
      foot.hidden = !showNote && copyBtn.hidden;
    }
  }

  function updateNewChatUI() {
    if (!els.newChatBtn) return;
    const active = !!(state.run && (state.run.status === 'running' || (state.run.synthesis && state.run.synthesis.status === 'running')));
    const disabled = !!(state.sending || active);
    els.newChatBtn.disabled = disabled;
    els.newChatBtn.title = disabled ? '当前一轮还在进行中，完成后再开启新对话' : '清空当前结果区，开始新对话（不会删除已生成的文件）';
  }

  function updateDispatchUI() {
    const running = !!(state.run && state.run.status === 'running');
    const busy = state.sending || running;
    els.dispatchBtn.disabled = busy;
    els.dispatchLabel.textContent = state.sending ? '派发中…' : running ? '成员工作中…' : '一句话开工';
    for (const lab of els.agentToggles.querySelectorAll('.toggle-chip')) {
      const id = lab.dataset.agent;
      const usable = appInfo(id).installed;
      const input = lab.querySelector('input');
      input.disabled = busy || !usable;
      lab.classList.toggle('is-disabled', busy || !usable);
      lab.classList.toggle('is-unavailable', !usable);
    }
    updateNewChatUI();
  }

  function renderRun() {
    const run = state.run;
    const badge = els.runBadge;
    if (!run) {
      badge.className = 'run-badge'; badge.textContent = '待命中';
      els.runText.textContent = DEFAULT_RUN_TEXT;
      els.synthCard.hidden = true;
    } else {
      const enabled = ORDER.filter((id) => run.agents && run.agents[id] && run.agents[id].enabled);
      const finished = enabled.filter((id) => run.agents[id].status === 'done' || run.agents[id].status === 'error');
      if (run.status === 'running') { badge.className = 'run-badge running'; badge.textContent = '进行中 · ' + finished.length + '/' + enabled.length + ' 位已出结果'; }
      else if (run.status === 'done') { badge.className = 'run-badge done'; badge.textContent = '本轮已完成'; }
      else { badge.className = 'run-badge error'; badge.textContent = '本轮未成功'; }
      els.runText.textContent = run.text;
      els.synthCard.hidden = false;
    }
    renderCards();
    renderSynth();
    updateDispatchUI();
  }

  // ---------- 渲染：整合区 ----------
  function renderSynth() {
    const run = state.run;
    els.synthCard.hidden = !run;
    const s = (run && run.synthesis) || { status: 'idle', text: '', error: null };
    const doneIds = run ? ORDER.filter((id) => run.agents && run.agents[id] && run.agents[id].status === 'done') : [];
    const running = !!(run && run.status === 'running');
    const ocUsable = !state.apps || appInfo('opencode').installed;
    const canSynth = !!run && !running && doneIds.length > 0 && s.status !== 'running' && ocUsable;
    els.synthBtn.disabled = !canSynth;
    let label;
    if (s.status === 'running') label = 'OpenCode 正在整合…';
    else if (running) label = '等待成员完成…';
    else if (!run) label = '让 OpenCode 整合结果（免费）';
    else if (!ocUsable) label = '需安装 OpenCode 才能整合';
    else if (s.status === 'done') label = '重新整合（免费）';
    else if (!doneIds.length) label = '没有可整合的结果';
    else label = '让 OpenCode 整合' + (doneIds.length === 3 ? '三份' : '现有') + '结果（免费）';
    els.synthBtn.textContent = label;
    els.synthCopyBtn.hidden = !(s.status === 'done' && s.text);

    let mode = 'idle';
    if (s.status === 'running') mode = 'running';
    else if (s.status === 'done') mode = 'done';
    else if (s.status === 'error') mode = 'syn-error';
    const bodyText = s.text || '';
    const sig = JSON.stringify([run ? run.id : '', mode, bodyText, s.error || '', doneIds.length, running, ocUsable]);
    if (els.synthBody.dataset.sig !== sig) {
      els.synthBody.dataset.sig = sig;
      els.synthBody.innerHTML = '';
      if (mode === 'idle') {
        const d = document.createElement('div'); d.className = 'synth-empty';
        if (!run) d.textContent = '';
        else if (!ocUsable) d.textContent = '整合由免费的 OpenCode 完成；安装并登录 OpenCode 后，即可一键汇总当前结果。';
        else if (running) d.textContent = '成员们正在工作，全部完成后即可一键整合。';
        else if (doneIds.length) d.textContent = '点击右上角按钮，让 OpenCode 把 ' + doneIds.length + ' 份结果整合成最终答复。';
        else d.textContent = '本轮没有成功完成的结果可供整合。';
        els.synthBody.appendChild(d);
      } else if (mode === 'running') {
        if (!bodyText) {
          const d = document.createElement('div'); d.className = 'synth-empty';
          d.innerHTML = '<span class="spinner"></span><span>OpenCode 正在汇总，请稍候…</span>';
          els.synthBody.appendChild(d);
        } else {
          renderRich(els.synthBody, bodyText);
          els.synthBody.scrollTop = els.synthBody.scrollHeight;
        }
      } else {
        if (s.error) { const eb = document.createElement('div'); eb.className = 'error-box'; eb.textContent = '⚠ 整合失败：' + s.error; els.synthBody.appendChild(eb); }
        if (bodyText) renderRich(els.synthBody, bodyText);
      }
    }
    updateNewChatUI();
  }

  function tickTimers() {
    const run = state.run; if (!run) return;
    for (const id of ORDER) {
      const a = run.agents && run.agents[id]; const card = state.cards[id];
      if (!a || !card || a.status !== 'running' || !a.startedAt) continue;
      const el = $('[data-role=elapsed]', card);
      if (el) { const t = fmtElapsed(Date.now() - a.startedAt); if (el.textContent !== t) el.textContent = t; }
    }
  }

  // ---------- 外观细节开关 ----------
  function applyDetailsMode() {
    document.body.classList.toggle('show-details', !!state.showDetails);
    if (!els.detailsToggle) return;
    els.detailsToggle.setAttribute('aria-pressed', state.showDetails ? 'true' : 'false');
    els.detailsToggle.textContent = state.showDetails ? '收起细节' : '执行细节';
  }

  // ---------- 模型设置：每位成员的大模型 ----------
  function renderModels() {
    const wrap = els.modelFields;
    if (!wrap) return;
    const models = state.models || {};
    if (els.modelFile) els.modelFile.textContent = models.configFile ? '写入本机配置文件' : '';
    wrap.innerHTML = '';
    for (const id of ORDER) {
      const m = models[id];
      if (!m) continue;
      const row = document.createElement('div'); row.className = 'model-row'; row.dataset.agent = id;
      const head = document.createElement('div'); head.className = 'model-row-head';
      const name = document.createElement('b'); name.textContent = m.name;
      const badge = document.createElement('span');
      if (!m.programmatic) { badge.className = 'model-badge manual'; badge.textContent = '需在应用内手动切换'; }
      else if (m.envLocked) { badge.className = 'model-badge locked'; badge.textContent = '环境变量锁定'; }
      else { badge.className = 'model-badge auto'; badge.textContent = '可程序化切换'; }
      head.appendChild(name); head.appendChild(badge); row.appendChild(head);

      const input = document.createElement('input');
      input.className = 'model-input'; input.type = 'text'; input.id = 'model-' + id;
      input.value = m.model || ''; input.spellcheck = false; input.autocomplete = 'off';
      input.disabled = !m.editable || !!m.envLocked;
      if (m.options && m.options.length) {
        const listId = 'model-list-' + id;
        const dl = document.createElement('datalist'); dl.id = listId;
        for (const o of m.options) { const opt = document.createElement('option'); opt.value = o; dl.appendChild(opt); }
        row.appendChild(dl); input.setAttribute('list', listId);
      }
      row.appendChild(input);

      const note = document.createElement('p'); note.className = 'model-note';
      if (m.programmatic) {
        note.textContent = m.mechanism + (m.envLocked ? '（当前由环境变量锁定，保存值要等去掉环境变量后才会生效）' : '');
      } else {
        note.textContent = m.mechanism + ' 替代方式：' + m.alternative;
      }
      row.appendChild(note);
      wrap.appendChild(row);
    }
    if (els.modelTip && models.doubao && !models.doubao.programmatic) {
      els.modelTip.textContent = '保存后立即生效，并写入本机配置文件；环境变量优先于配置文件。豆包工作的模型无法程序化切换，需在它自己的窗口里手动选择。';
    }
  }

  async function saveModels(e) {
    if (e) e.preventDefault();
    const models = state.models || {};
    const body = {};
    for (const id of ORDER) {
      const m = models[id];
      if (!m || !m.editable || m.envLocked) continue;
      const input = document.getElementById('model-' + id);
      if (input && input.value.trim() !== m.model) body[id] = input.value.trim();
    }
    if (!Object.keys(body).length) { toast('模型没有改动'); return; }
    if (els.modelSaveBtn) { els.modelSaveBtn.disabled = true; els.modelSaveBtn.textContent = '保存中…'; }
    try {
      const res = await apiFetch('/api/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('保存失败 HTTP ' + res.status));
      state.models = data.models || state.models;
      renderModels();
      toast('模型设置已保存并生效');
    } catch (err) {
      toast('保存模型设置失败：' + err.message);
    } finally {
      if (els.modelSaveBtn) { els.modelSaveBtn.disabled = false; els.modelSaveBtn.textContent = '保存模型设置'; }
    }
  }

  async function resetModels() {
    if (els.modelResetBtn) els.modelResetBtn.disabled = true;
    try {
      const res = await apiFetch('/api/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reset: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('恢复失败 HTTP ' + res.status));
      state.models = data.models || state.models;
      renderModels();
      toast('已恢复默认模型');
    } catch (err) {
      toast('恢复默认失败：' + err.message);
    } finally {
      if (els.modelResetBtn) els.modelResetBtn.disabled = false;
    }
  }

  // ---------- 操作 ----------
  function autosize() {
    const el = els.promptInput;
    el.style.height = 'auto';
    el.style.height = Math.min(200, Math.max(72, el.scrollHeight)) + 'px';
  }

  async function dispatch() {
    if (state.sending) return;
    const text = els.promptInput.value.trim();
    if (!text) { toast('请先输入一句话需求'); els.promptInput.focus(); return; }
    if (state.run && state.run.status === 'running') { toast('上一轮还在进行中，请等成员们完成后再派发'); return; }
    const agents = {};
    for (const id of ORDER) agents[id] = state.selected[id] !== false && appInfo(id).installed;
    if (!agents.opencode && !agents.doubao && !agents.workbuddy) { toast('请至少勾选一位已安装的成员'); return; }
    state.sending = true; updateDispatchUI();
    try {
      const res = await apiFetch('/api/dispatch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, agents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('派发失败 HTTP ' + res.status));
      els.promptInput.value = ''; autosize();
      if (agents.doubao) toast('已派发：豆包工作本次会消耗少量 AI 额度');
      setTimeout(() => refreshApps(false), 800);
    } catch (e) {
      toast('派发失败：' + e.message);
    } finally {
      state.sending = false; updateDispatchUI();
    }
  }

  async function newConversation() {
    if (els.newChatBtn.disabled) { toast('当前一轮还在进行中，完成后再开启新对话'); return; }
    if (!state.run) {
      els.promptInput.focus();
      toast('当前已是新对话，直接输入需求即可');
      return;
    }
    els.newChatBtn.disabled = true;
    try {
      const res = await apiFetch('/api/new', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: state.run.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || '操作失败');
      state.run = null;
      renderRun();
      els.promptInput.focus();
      toast('已开启新对话，输入下一句话即可开工');
    } catch (e) {
      toast('开启新对话失败：' + e.message);
      updateNewChatUI();
    }
  }

  async function synthesize() {
    const run = state.run;
    if (!run || els.synthBtn.disabled) return;
    els.synthBtn.disabled = true; els.synthBtn.textContent = 'OpenCode 正在整合…';
    try {
      const res = await apiFetch('/api/synthesize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: run.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) { toast(data.error || '发起整合失败'); renderSynth(); }
    } catch (e) {
      toast('发起整合失败：' + e.message);
      renderSynth();
    }
  }

  async function copyText(text, btn) {
    if (!text) return;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {}
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
    }
    toast(ok ? '已复制到剪贴板' : '复制失败，请手动选择文本复制');
    if (ok && btn) {
      const old = btn.textContent; btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = old; }, 1200);
    }
  }

  let recog = null;
  function toggleVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('当前环境不支持浏览器语音识别，请使用键盘或系统输入法的语音输入'); return; }
    if (recog) { try { recog.stop(); } catch {} return; }
    try {
      recog = new SR(); recog.lang = 'zh-CN'; recog.interimResults = true; recog.continuous = false;
      const base = els.promptInput.value;
      let finalText = '';
      recog.onstart = () => { els.micBtn.classList.add('listening'); toast('正在听… 请说话'); };
      recog.onresult = (ev) => {
        let interim = ''; finalText = '';
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
        }
        els.promptInput.value = (base ? base + ' ' : '') + finalText + interim;
        autosize();
      };
      recog.onerror = (ev) => {
        if (ev.error !== 'aborted' && ev.error !== 'no-speech') toast('语音识别不可用（' + ev.error + '），请检查麦克风权限或直接用键盘输入');
      };
      recog.onend = () => { recog = null; els.micBtn.classList.remove('listening'); };
      recog.start();
    } catch (e) { recog = null; els.micBtn.classList.remove('listening'); toast('无法启动语音识别：' + e.message); }
  }

  async function fetchState() {
    const r = await apiFetch('/api/state');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  }
  function applyState(data) {
    state.meta = data.meta || {}; state.order = data.order || ORDER;
    state.run = data.run || null; state.apps = data.apps || null; state.models = data.models || null;
    state.serverInfo = data.server || null;
  }
  async function resync() {
    try {
      const data = await fetchState();
      state.run = data.run || null; state.apps = data.apps || null;
      state.models = data.models || state.models; state.serverInfo = data.server || null;
      if (data.meta) state.meta = data.meta;
      renderApps(); renderRun(); renderModels();
    } catch {}
  }

  function connectEvents() {
    const es = new EventSource('/api/events');
    es.onopen = () => { if (state.esWasDown) { state.esWasDown = false; resync(); } };
    es.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg && msg.type === 'run') {
        state.run = msg.run || null;
        if (state.cards.opencode) renderRun();
      }
    };
    es.onerror = () => { state.esWasDown = true; };
  }

  function bindEvents() {
    els.dispatchBtn.addEventListener('click', dispatch);
    els.newChatBtn.addEventListener('click', newConversation);
    els.promptInput.addEventListener('input', autosize);
    els.promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); dispatch(); }
    });
    els.synthBtn.addEventListener('click', synthesize);
    els.modelForm.addEventListener('submit', saveModels);
    els.modelResetBtn.addEventListener('click', resetModels);
    els.synthCopyBtn.addEventListener('click', () => copyText((state.run && state.run.synthesis && state.run.synthesis.text) || '', els.synthCopyBtn));
    els.micBtn.addEventListener('click', toggleVoice);
    els.detailsToggle.addEventListener('click', () => {
      state.showDetails = !state.showDetails;
      saveShowDetails(); applyDetailsMode(); renderCards();
    });
    els.recheckBtn.addEventListener('click', () => refreshApps(true));
    els.setupBanner.addEventListener('click', (e) => {
      if (e.target.closest('#bannerRecheckBtn')) refreshApps(true);
    });
    document.addEventListener('click', (e) => {
      if (els.statusMenu.open && !els.statusMenu.contains(e.target)) els.statusMenu.open = false;
      if (els.modelMenu && els.modelMenu.open && !els.modelMenu.contains(e.target)) els.modelMenu.open = false;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && els.statusMenu.open) { els.statusMenu.open = false; els.statusSummary.focus(); }
      if (e.key === 'Escape' && els.modelMenu && els.modelMenu.open) els.modelMenu.open = false;
    });
    els.cards.addEventListener('click', async (e) => {
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        const id = copyBtn.dataset.copy;
        const a = state.run && state.run.agents && state.run.agents[id];
        copyText((a && a.text) || '', copyBtn);
        return;
      }
      const rev = e.target.closest('[data-reveal]');
      if (rev) {
        try {
          const res = await apiFetch('/api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: rev.dataset.reveal }) });
          const d = await res.json().catch(() => ({}));
          if (!res.ok || !d.ok) toast(d.error || '打开文件夹失败');
        } catch { toast('打开文件夹失败'); }
      }
    });
  }

  async function init() {
    for (const id of [
      'toast', 'statusMenu', 'statusSummary', 'appStatusDot', 'appStatusText', 'appStatusList', 'recheckBtn',
      'newChatBtn', 'setupBanner', 'promptInput', 'micBtn', 'dispatchBtn', 'dispatchLabel', 'agentToggles',
      'runBadge', 'runText', 'detailsToggle', 'cards', 'synthCard', 'synthBtn', 'synthCopyBtn', 'synthBody', 'srvInfo',
      'modelMenu', 'modelForm', 'modelFields', 'modelFile', 'modelTip', 'modelSaveBtn', 'modelResetBtn',
    ]) els[id] = document.getElementById(id);
    bindEvents();
    applyDetailsMode();
    try {
      const data = await fetchState();
      applyState(data);
      buildToggles(); buildCards(); renderModels();
      if (state.serverInfo) els.srvInfo.textContent = '服务端口 ' + state.serverInfo.port;
      renderApps(); renderRun(); autosize();
    } catch (e) {
      toast('正在连接协同台服务…');
    }
    connectEvents();
    setInterval(tickTimers, 250);
    setInterval(() => refreshApps(false), 7000);
    // 页面打开时服务尚未就绪的情况：自动重试拉取基础信息
    if (!state.meta.opencode) {
      const timer = setInterval(async () => {
        try {
          const data = await fetchState();
          if (!state.meta.opencode) {
            applyState(data); buildToggles(); buildCards(); renderModels();
            if (state.serverInfo) els.srvInfo.textContent = '服务端口 ' + state.serverInfo.port;
            renderApps(); renderRun(); autosize();
          }
          clearInterval(timer);
        } catch {}
      }, 1500);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

(() => {
  'use strict';
  const ORDER = ['opencode', 'doubao', 'workbuddy'];
  const STATUS_TEXT = { idle: '待命', queued: '排队中', running: '进行中', done: '已完成', error: '出错', skipped: '未启用' };
  const DEFAULT_RUN_TEXT = '还没有派发任务 —— 在上面输入一句话，三位成员会同时开始。';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const FILE_SVG = '<svg class="file-ic" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path><path d="M14 3v5h5"></path><path d="M9 13h6M9 17h4"></path></svg>';
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>';
  const EMPTY_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4"></path><path d="M6.3 6.3l2.2 2.2M15.5 15.5l2.2 2.2M17.7 6.3l-2.2 2.2M8.5 15.5l-2.2 2.2"></path></svg>';

  const $ = (sel, root = document) => root.querySelector(sel);
  const state = { meta: {}, order: ORDER, apps: null, run: null, sending: false, selected: loadSelected(), cards: {}, serverInfo: null, esWasDown: false };
  const els = {};

  function loadSelected() {
    try {
      const v = JSON.parse(localStorage.getItem('sanrenxing.selected') || '{}');
      return { opencode: v.opencode !== false, doubao: v.doubao !== false, workbuddy: v.workbuddy !== false };
    } catch { return { opencode: true, doubao: true, workbuddy: true }; }
  }
  function saveSelected() { try { localStorage.setItem('sanrenxing.selected', JSON.stringify(state.selected)); } catch {} }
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

  // ---------- 构建界面 ----------
  function buildToggles() {
    const wrap = els.agentToggles; wrap.innerHTML = '';
    for (const id of ORDER) {
      const m = state.meta[id]; if (!m) continue;
      const label = document.createElement('label');
      label.className = 'toggle-chip'; label.dataset.agent = id; label.style.setProperty('--accent', m.accent);
      label.innerHTML = '<input type="checkbox"><span class="check">' + CHECK_SVG + '</span><span class="dot"></span><span class="t-name"></span><span class="t-note"></span>';
      const input = $('input', label);
      input.checked = state.selected[id] !== false;
      input.addEventListener('change', () => {
        state.selected[id] = input.checked; saveSelected();
        if (!state.run) renderCards();
      });
      $('.t-name', label).textContent = m.name;
      const note = $('.t-note', label);
      note.textContent = id === 'doubao' ? '消耗 AI 额度' : id === 'workbuddy' ? '免费模型' : '免费 $0';
      if (id === 'doubao') note.classList.add('paid');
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

  // ---------- 渲染：应用状态 ----------
  function renderApps() {
    const apps = state.apps || {};
    const items = [];
    const oc = apps.opencode;
    if (oc && oc.ready) items.push({ text: 'OpenCode 就绪', dot: 'ok', title: 'OpenCode CLI 可用（默认使用免费模型）' });
    else items.push({ text: 'OpenCode 未找到', dot: 'err', title: '未找到 opencode-cli.exe：请先安装并登录 OpenCode 桌面版，或在 config.local.json 中配置 opencode.exe' });
    const db = apps.doubao;
    if (db && db.ready) items.push({ text: '豆包工作 已连接', dot: 'ok', title: '豆包工作已开启自动化端口 ' + db.port + '（派发时会消耗 AI 额度）' });
    else if (db && db.exeFound === false) items.push({ text: '豆包工作 未找到', dot: 'err', title: '未检测到豆包工作安装路径：请先安装豆包工作，或在 config.local.json 中配置 doubao.exe' });
    else if (db && db.process) items.push({ text: '豆包工作 需重启', dot: 'warn', title: '豆包工作正在运行但未开启调试端口 ' + db.port + '。请从托盘完全退出后重新派发，协同台会自动带参数启动它。' });
    else if (db && db.cdp) items.push({ text: '豆包工作 加载中', dot: 'warn', title: '已检测到调试端口，等待聊天页面加载' });
    else items.push({ text: '豆包工作 未启动', dot: 'off', title: '首次派发时会自动启动（--remote-debugging-port=' + ((db && db.port) || 9333) + '）' });
    const wb = apps.workbuddy;
    if (wb && wb.ready) items.push({ text: 'WorkBuddy 已连接', dot: 'ok', title: 'WorkBuddy 已开启自动化端口 ' + wb.port + '；当前活跃任务 ' + (wb.taskSessions || 0) + ' 个' });
    else if (wb && wb.exeFound === false) items.push({ text: 'WorkBuddy 未找到', dot: 'err', title: '未检测到 WorkBuddy 安装路径：请先安装 WorkBuddy，或在 config.local.json 中配置 workbuddy.exe' });
    else if (wb && wb.process) items.push({ text: 'WorkBuddy 需重启', dot: 'warn', title: 'WorkBuddy 正在运行但未开启调试端口 ' + wb.port + '。请完全退出后重新派发，协同台会自动带参数启动它。' });
    else if (wb && wb.cdp) items.push({ text: 'WorkBuddy 加载中', dot: 'warn', title: '已检测到调试端口，等待应用页面加载' });
    else items.push({ text: 'WorkBuddy 未启动', dot: 'off', title: '首次派发时会自动启动（--remote-debugging-port=' + ((wb && wb.port) || 9331) + '）' });
    els.appStatus.innerHTML = '';
    for (const it of items) {
      const el = document.createElement('span'); el.className = 'status-pill'; el.title = it.title || '';
      el.innerHTML = '<span class="dot ' + it.dot + '"></span>';
      const sp = document.createElement('span'); sp.textContent = it.text; el.appendChild(sp);
      els.appStatus.appendChild(el);
    }
  }

  // ---------- 渲染：三张卡片 ----------
  function renderCards() {
    const run = state.run;
    for (const id of ORDER) {
      const card = state.cards[id]; if (!card) continue;
      const m = state.meta[id];
      const a = run && run.agents ? run.agents[id] : null;
      let status, phase, text = '', error = null, tools = [], files = [], elapsedText = '', costNote = '';
      if (!a) {
        status = state.selected[id] === false ? 'skipped' : 'idle';
        phase = status === 'skipped' ? '本次未启用' : '等待派发';
        costNote = status === 'skipped' ? '未调用，不消耗额度' : (id === 'doubao' ? '勾选并派发后才会调用（消耗额度）' : m.idleHint);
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
      const showAct = status === 'running' || status === 'queued' || status === 'done' || status === 'error';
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
      toolsEl.hidden = toolList.length === 0;
      if (toolList.length) {
        toolsEl.innerHTML = '';
        for (const t of toolList) {
          const chip = document.createElement('span'); chip.className = 'tool-chip ' + (t.status || '');
          const dot = document.createElement('span'); dot.className = 'tdot'; chip.appendChild(dot);
          const label = document.createElement('span');
          label.textContent = (t.status === 'failed' ? '失败：' : '') + (t.title || '工具调用');
          chip.appendChild(label); toolsEl.appendChild(chip);
        }
      }

      const out = $('[data-role=output]', card);
      let mode;
      if (status === 'idle') mode = 'idle';
      else if (status === 'skipped') mode = 'skipped';
      else if (status === 'queued') mode = 'queued';
      else if (status === 'running') mode = text ? 'text' : 'waiting';
      else if (status === 'done') mode = 'text';
      else mode = 'error';
      const sig = JSON.stringify([mode, text, error, m.name]);
      if (out.dataset.sig !== sig) {
        const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 48;
        out.dataset.sig = sig;
        out.innerHTML = '';
        if (mode === 'idle' || mode === 'skipped') {
          const box = document.createElement('div'); box.className = 'empty-state';
          box.innerHTML = '<div class="empty-icon">' + EMPTY_SVG + '</div><div class="empty-title"></div><div class="empty-sub"></div>';
          $('.empty-title', box).textContent = mode === 'skipped' ? (a ? '本次未启用' : '已取消勾选') : '等待派发';
          $('.empty-sub', box).textContent = mode === 'skipped' ? '未调用「' + m.name + '」，不会消耗额度。' : m.desc;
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
          const a = document.createElement('a'); a.className = 'file-link';
          a.href = '/api/file?path=' + encodeURIComponent(f.path); a.target = '_blank'; a.rel = 'noopener';
          a.title = '打开：' + f.path + '（' + fmtSize(f.size) + '）'; a.textContent = f.name;
          const size = document.createElement('span'); size.className = 'file-size'; size.textContent = fmtSize(f.size);
          const rev = document.createElement('button'); rev.type = 'button'; rev.className = 'reveal-btn';
          rev.dataset.reveal = f.path; rev.title = '在文件夹中显示'; rev.innerHTML = FOLDER_SVG;
          chip.appendChild(a); chip.appendChild(size); chip.appendChild(rev);
          filesEl.appendChild(chip);
        }
      }

      const note = $('[data-role=note]', card);
      note.textContent = costNote; note.title = costNote;
      const copyBtn = $('[data-copy]', card);
      copyBtn.disabled = !(text && (status === 'done' || status === 'running' || status === 'error'));
    }
  }

  function updateDispatchUI() {
    const running = !!(state.run && state.run.status === 'running');
    const busy = state.sending || running;
    els.dispatchBtn.disabled = busy;
    els.dispatchLabel.textContent = state.sending ? '派发中…' : running ? '成员工作中…' : '一句话开工';
    for (const lab of els.agentToggles.querySelectorAll('.toggle-chip')) {
      const input = lab.querySelector('input'); input.disabled = busy;
      lab.classList.toggle('is-disabled', busy);
    }
  }

  function renderRun() {
    const run = state.run;
    const badge = els.runBadge;
    if (!run) {
      badge.className = 'run-badge'; badge.textContent = '待命中';
      els.runText.textContent = DEFAULT_RUN_TEXT;
    } else {
      const enabled = ORDER.filter((id) => run.agents && run.agents[id] && run.agents[id].enabled);
      const finished = enabled.filter((id) => run.agents[id].status === 'done' || run.agents[id].status === 'error');
      if (run.status === 'running') { badge.className = 'run-badge running'; badge.textContent = '进行中 · ' + finished.length + '/' + enabled.length + ' 位已出结果'; }
      else if (run.status === 'done') { badge.className = 'run-badge done'; badge.textContent = '本轮已完成'; }
      else { badge.className = 'run-badge error'; badge.textContent = '本轮未成功'; }
      els.runText.textContent = run.text;
    }
    renderCards();
    renderSynth();
    updateDispatchUI();
  }

  // ---------- 渲染：整合区 ----------
  function renderSynth() {
    const run = state.run;
    const s = (run && run.synthesis) || { status: 'idle', text: '', error: null };
    const doneIds = run ? ORDER.filter((id) => run.agents && run.agents[id] && run.agents[id].status === 'done') : [];
    const running = !!(run && run.status === 'running');
    const canSynth = !!run && !running && doneIds.length > 0 && s.status !== 'running';
    els.synthBtn.disabled = !canSynth;
    let label;
    if (s.status === 'running') label = 'OpenCode 正在整合…';
    else if (running) label = '等待成员完成…';
    else if (!run) label = '让 OpenCode 整合结果（免费）';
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
    const sig = JSON.stringify([run ? run.id : '', mode, bodyText, s.error || '', doneIds.length, running]);
    if (els.synthBody.dataset.sig === sig) return;
    els.synthBody.dataset.sig = sig;
    els.synthBody.innerHTML = '';
    if (mode === 'idle') {
      const d = document.createElement('div'); d.className = 'synth-empty';
      d.textContent = run
        ? (running ? '成员们正在工作，全部完成后即可一键整合。' : doneIds.length ? '点击右上角按钮，让 OpenCode 把 ' + doneIds.length + ' 份结果整合成最终答复。' : '本轮没有成功完成的结果可供整合。')
        : '三位成员完成后，点击右上角按钮生成整合答复。';
      els.synthBody.appendChild(d);
    } else if (mode === 'running') {
      if (!bodyText) {
        const d = document.createElement('div'); d.className = 'synth-empty';
        d.innerHTML = '<span class="spinner"></span><span>OpenCode 正在汇总，请稍候…</span>';
        els.synthBody.appendChild(d);
      } else {
        if (bodyText) renderRich(els.synthBody, bodyText);
        if (mode === 'running' && bodyText) els.synthBody.scrollTop = els.synthBody.scrollHeight;
      }
    } else {
      if (s.error) { const eb = document.createElement('div'); eb.className = 'error-box'; eb.textContent = '⚠ 整合失败：' + s.error; els.synthBody.appendChild(eb); }
      if (bodyText) renderRich(els.synthBody, bodyText);
    }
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

  // ---------- 操作 ----------
  function autosize() {
    const el = els.promptInput;
    el.style.height = 'auto';
    el.style.height = Math.min(200, Math.max(76, el.scrollHeight)) + 'px';
  }

  async function dispatch() {
    if (state.sending) return;
    const text = els.promptInput.value.trim();
    if (!text) { toast('请先输入一句话需求'); els.promptInput.focus(); return; }
    if (state.run && state.run.status === 'running') { toast('上一轮还在进行中，请等成员们完成后再派发'); return; }
    const agents = { opencode: !!state.selected.opencode, doubao: !!state.selected.doubao, workbuddy: !!state.selected.workbuddy };
    if (!agents.opencode && !agents.doubao && !agents.workbuddy) { toast('至少勾选一位成员'); return; }
    state.sending = true; updateDispatchUI();
    try {
      const res = await fetch('/api/dispatch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, agents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('派发失败 HTTP ' + res.status));
      els.promptInput.value = ''; autosize();
      if (agents.doubao) toast('已派发：豆包工作本次会消耗少量 AI 额度');
      setTimeout(refreshApps, 800);
    } catch (e) {
      toast('派发失败：' + e.message);
    } finally {
      state.sending = false; updateDispatchUI();
    }
  }

  async function synthesize() {
    const run = state.run;
    if (!run || els.synthBtn.disabled) return;
    els.synthBtn.disabled = true; els.synthBtn.textContent = 'OpenCode 正在整合…';
    try {
      const res = await fetch('/api/synthesize', {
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

  async function refreshApps() {
    try {
      const r = await fetch('/api/apps', { cache: 'no-store' });
      const d = await r.json();
      if (d && d.apps) { state.apps = d.apps; renderApps(); }
    } catch {}
  }

  async function fetchState() {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  }
  function applyState(data) {
    state.meta = data.meta || {}; state.order = data.order || ORDER;
    state.run = data.run || null; state.apps = data.apps || null; state.serverInfo = data.server || null;
  }
  async function resync() {
    try {
      const data = await fetchState();
      state.run = data.run || null; state.apps = data.apps || null; state.serverInfo = data.server || null;
      renderApps(); renderRun();
    } catch {}
  }

  function connectEvents() {
    const es = new EventSource('/api/events');
    es.onopen = () => { if (state.esWasDown) { state.esWasDown = false; resync(); } };
    es.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg && msg.type === 'run') {
        state.run = msg.run;
        if (state.cards.opencode) renderRun();
      }
    };
    es.onerror = () => { state.esWasDown = true; };
  }

  function bindEvents() {
    els.dispatchBtn.addEventListener('click', dispatch);
    els.promptInput.addEventListener('input', autosize);
    els.promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); dispatch(); }
    });
    els.synthBtn.addEventListener('click', synthesize);
    els.synthCopyBtn.addEventListener('click', () => copyText((state.run && state.run.synthesis && state.run.synthesis.text) || '', els.synthCopyBtn));
    els.micBtn.addEventListener('click', toggleVoice);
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
          const res = await fetch('/api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: rev.dataset.reveal }) });
          const d = await res.json().catch(() => ({}));
          if (!res.ok || !d.ok) toast(d.error || '打开文件夹失败');
        } catch { toast('打开文件夹失败'); }
      }
    });
  }

  async function init() {
    for (const id of ['toast', 'appStatus', 'runBadge', 'promptInput', 'micBtn', 'dispatchBtn', 'dispatchLabel', 'agentToggles', 'runText', 'cards', 'synthBtn', 'synthCopyBtn', 'synthBody', 'srvInfo']) els[id] = document.getElementById(id);
    bindEvents();
    try {
      const data = await fetchState();
      applyState(data);
      buildToggles(); buildCards();
      if (state.serverInfo) els.srvInfo.textContent = '服务端口 ' + state.serverInfo.port;
      renderApps(); renderRun(); autosize();
    } catch (e) {
      toast('正在连接协同台服务…');
    }
    connectEvents();
    setInterval(tickTimers, 250);
    setInterval(refreshApps, 7000);
    // 页面打开时服务尚未就绪的情况：自动重试拉取基础信息
    if (!state.meta.opencode) {
      const timer = setInterval(async () => {
        try {
          const data = await fetchState();
          if (!state.meta.opencode) {
            applyState(data); buildToggles(); buildCards();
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

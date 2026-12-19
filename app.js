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
  const state = {
    meta: {}, order: ORDER, apps: null, run: null, sending: false, models: null, modelSaving: false,
    selected: loadSelected(), autoDisabled: loadAutoDisabled(), showDetails: loadShowDetails(),
    refreshingApps: false, refreshingModels: false, customDraft: '', cards: {}, serverInfo: null, esWasDown: false,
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
      const m = state.meta.opencode;
      const free = !m || !m.model || m.model.free;
      if (a.ready) return { installed: true, ready: true, dot: 'ok', status: '已就绪 · ' + (free ? '免费模型' : '所选模型可能计费') };
      return { installed: false, ready: false, dot: 'err', status: '未检测到 OpenCode CLI', link: APP_LINKS.opencode };
    }
    const a = apps[id] || {};
    if (a.exeFound === false) return { installed: false, ready: false, dot: 'err', status: '未安装', link: APP_LINKS[id] };
    if (a.ready) {
      if (id === 'doubao') return { installed: true, ready: true, dot: 'ok', status: '已连接 · 派发会消耗额度' };
      const m = state.meta.workbuddy;
      const free = !m || !m.model || m.model.free;
      return { installed: true, ready: true, dot: free ? 'ok' : 'warn', status: '已连接 · ' + (free ? '免费模型' : '所选模型会扣积分') };
    }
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
        const paidOc = id === 'opencode' && state.meta.opencode && state.meta.opencode.model && !state.meta.opencode.model.free;
        const paidWb = id === 'workbuddy' && state.meta.workbuddy && state.meta.workbuddy.model && !state.meta.workbuddy.model.free;
        if (inf.ready && id === 'doubao') { tag.className = 'status-tag paid'; tag.textContent = '消耗额度'; }
        else if (inf.ready && (paidOc || paidWb)) { tag.className = 'status-tag paid'; tag.textContent = id === 'opencode' ? '可能计费' : '会扣积分'; }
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
      const r = await fetch('/api/apps' + (force ? '?force=1' : ''), { cache: 'no-store' });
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

  // ---------- 成员模型设置 ----------
  function modelOption(agent, id) {
    const st = state.models && state.models.agents && state.models.agents[agent];
    if (st) {
      const hit = (st.options || []).filter((o) => o.id === id)[0];
      if (hit) return hit;
      if (st.descriptor && st.descriptor.id === id) return st.descriptor;
    }
    const mm = state.meta[agent] && state.meta[agent].model;
    if (mm && mm.id === id) return mm;
    return null;
  }
  function looksFree(agent, id) {
    const o = modelOption(agent, id);
    if (o) return !!o.free;
    if (agent === 'doubao') return false;
    return /(^|[\/:._-])free($|[\/:._-])/i.test(String(id || ''));
  }
  function modelDisplayName(agent, id) {
    const o = modelOption(agent, id);
    return (o && o.name) || id || '';
  }
  function applyModelsPayload(d) {
    if (d && d.agents) state.models = { agents: d.agents };
    if (d && d.meta) state.meta = d.meta;
  }
  function syncModelSummary() {
    if (!els.modelSummary) return;
    const agents = state.models && state.models.agents ? state.models.agents : null;
    let custom = 0;
    const names = [];
    for (const id of ORDER) {
      const st = agents && agents[id];
      const m = state.meta[id];
      if (!st) continue;
      if (!st.isDefault) custom += 1;
      names.push((m ? m.name : id) + ' ' + (st.descriptor ? st.descriptor.name : st.selected));
    }
    if (els.modelCount) {
      els.modelCount.hidden = custom === 0;
      els.modelCount.textContent = custom ? '已自定义 ' + custom : '';
    }
    els.modelSummary.title = names.length ? '当前模型：' + names.join(' · ') : '调整每位成员使用的大模型';
  }
  function mk(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function modelTagInfo(agent, d) {
    if (agent === 'doubao') return { text: '消耗额度', tone: 'paid' };
    if (d && d.free) return { text: '免费', tone: 'free' };
    return { text: agent === 'opencode' ? '可能计费' : '扣积分', tone: 'paid' };
  }
  function modelOptionLabel(agent, o) {
    const bits = [];
    if (o.isDefault) bits.push('默认');
    if (agent === 'doubao') {
      if (typeof o.multiplier === 'number') bits.push(o.multiplier.toFixed(2) + 'x');
      if (o.tag) bits.push(o.tag);
    } else if (agent === 'workbuddy') {
      if (o.free) bits.push('免费');
      else if (typeof o.multiplier === 'number') bits.push('x' + o.multiplier.toFixed(2));
    } else {
      bits.push(o.free ? '免费' : '可能计费');
    }
    return o.name + (bits.length ? '（' + bits.join(' · ') + '）' : '');
  }

  function renderModelPanel() {
    const wrap = els.modelPanel;
    if (!wrap) return;
    wrap.innerHTML = '';
    const agents = state.models && state.models.agents ? state.models.agents : null;
    const head = mk('div', 'model-panel-head');
    const ht = mk('div', 'model-panel-title');
    ht.appendChild(mk('b', '', '成员模型'));
    ht.appendChild(mk('span', 'model-panel-sub', '每位成员独立选择 · 仅保存在本机'));
    head.appendChild(ht);
    let customCount = 0;
    if (agents) for (const id of ORDER) if (agents[id] && !agents[id].isDefault) customCount += 1;
    const resetAll = mk('button', 'mini-btn', state.modelSaving ? '保存中…' : '全部恢复默认');
    resetAll.type = 'button'; resetAll.id = 'modelsResetAllBtn';
    resetAll.disabled = customCount === 0 || state.modelSaving;
    head.appendChild(resetAll);
    wrap.appendChild(head);

    if (!agents) {
      wrap.appendChild(mk('p', 'model-empty', '模型目录还没有加载完成，请稍候或刷新页面重试。'));
      return;
    }

    for (const id of ORDER) {
      const st = agents[id], m = state.meta[id];
      if (!st) continue;
      const d = st.descriptor || { id: st.selected, name: st.selected, free: false, costHint: '' };
      const row = mk('div', 'model-row');
      row.dataset.modelAgent = id;
      if (m) { row.style.setProperty('--accent', m.accent); row.style.setProperty('--soft', m.soft); }
      const rh = mk('div', 'model-row-head');
      rh.appendChild(mk('span', 'model-avatar' + (id === 'opencode' ? ' icon' : ''), m ? m.icon : ''));
      const nameWrap = mk('div', 'model-name-wrap');
      nameWrap.appendChild(mk('b', 'model-name', m ? m.name : id));
      const defaultOpt = (st.options || []).filter((o) => o.id === st.defaultModel)[0];
      const defaultName = defaultOpt ? defaultOpt.name : st.defaultModel;
      if (!st.isDefault) nameWrap.appendChild(mk('span', 'model-custom-tag', '已自定义 · 默认 ' + defaultName));
      rh.appendChild(nameWrap);
      const ti = modelTagInfo(id, d);
      rh.appendChild(mk('span', 'model-tag ' + ti.tone, ti.text));
      const reset = mk('button', 'mini-btn', '恢复默认');
      reset.type = 'button'; reset.dataset.modelReset = id; reset.disabled = !!st.isDefault || state.modelSaving;
      reset.title = st.isDefault ? '当前已是默认模型' : '恢复默认模型：' + defaultName;
      rh.appendChild(reset);
      row.appendChild(rh);

      const sel = document.createElement('select');
      sel.className = 'model-select';
      sel.dataset.modelSelect = id;
      sel.setAttribute('aria-label', (m ? m.name : id) + ' 使用的大模型');
      sel.disabled = state.modelSaving;
      let hasSel = false;
      for (const o of st.options || []) {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = modelOptionLabel(id, o);
        opt.selected = o.id === st.selected;
        if (opt.selected) hasSel = true;
        sel.appendChild(opt);
      }
      if (!hasSel && st.selected) {
        const opt = document.createElement('option');
        const dd = Object.assign({}, d, { id: st.selected, name: modelDisplayName(id, st.selected), isDefault: false });
        opt.value = st.selected;
        opt.textContent = modelOptionLabel(id, dd);
        opt.selected = true;
        sel.appendChild(opt);
      }
      row.appendChild(sel);

      let hint = d.costHint || '';
      if (id === 'doubao') hint += (hint ? '。' : '') + '下次派发发送前自动切换；切换失败会中止发送，不消耗额度';
      else if (id === 'workbuddy') hint += (hint ? '。' : '') + '下次派发前自动切换；不可用会直接报错中止';
      else hint += (hint ? '。' : '') + '派发与最终整合都会使用该模型';
      row.appendChild(mk('p', 'model-hint', hint));

      if (st.allowsCustom) {
        const crow = mk('div', 'model-custom');
        const input = document.createElement('input');
        input.type = 'text'; input.id = 'ocCustomInput'; input.className = 'model-input';
        input.maxLength = 120; input.spellcheck = false; input.autocomplete = 'off';
        input.placeholder = '自定义 provider/model，例如 opencode/xxx';
        input.value = state.customDraft || '';
        input.setAttribute('aria-label', '自定义 OpenCode 模型 ID');
        crow.appendChild(input);
        const use = mk('button', 'mini-btn', '使用自定义');
        use.type = 'button'; use.id = 'ocCustomBtn'; use.disabled = state.modelSaving;
        crow.appendChild(use);
        row.appendChild(crow);

        const disc = st.discovery || {};
        const drow = mk('div', 'model-discovery');
        const dtxt = disc.source === 'cli'
          ? '已从本机 OpenCode CLI 读取免费模型目录'
          : (disc.error ? '未读取到 CLI 目录，使用内置免费模型列表' : '使用内置免费模型列表');
        drow.appendChild(mk('span', 'model-discovery-text', dtxt));
        const rf = mk('button', 'mini-btn', state.refreshingModels ? '刷新中…' : '刷新目录');
        rf.type = 'button'; rf.id = 'ocRefreshBtn'; rf.disabled = state.refreshingModels || state.modelSaving;
        rf.title = '执行 opencode-cli models 只读刷新模型列表（不会发起推理，也不消耗额度）';
        drow.appendChild(rf);
        row.appendChild(drow);
      }
      wrap.appendChild(row);
    }

    const run = state.run;
    if (run && run.models) {
      const diffs = ORDER.filter((id) => run.models[id] && agents[id] && run.models[id] !== agents[id].selected)
        .map((id) => (state.meta[id] ? state.meta[id].name : id) + ' ' + modelDisplayName(id, run.models[id]));
      if (diffs.length) wrap.appendChild(mk('p', 'model-run-note', '当前结果区仍使用派发时的模型快照：' + diffs.join(' · ')));
    }
    wrap.appendChild(mk('p', 'status-tip model-panel-tip', '模型按轮次快照：进行中的这一轮保持派发时的模型，新设置从下一次派发起生效。'));
  }

  function onModelsChanged() {
    syncModelSummary();
    buildToggles();
    buildCards();
    renderApps();
    renderRun();
  }

  async function saveModel(agent, model) {
    if (state.modelSaving) return false;
    state.modelSaving = true;
    try {
      const r = await fetch('/api/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent, model }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || ('保存失败 HTTP ' + r.status));
      state.customDraft = '';
      applyModelsPayload(d);
      onModelsChanged();
      const st = state.models && state.models.agents && state.models.agents[agent];
      const nm = state.meta[agent] ? state.meta[agent].name : agent;
      if (st && st.isDefault) toast('已恢复默认模型：' + st.descriptor.name);
      else toast('已为 ' + nm + ' 选择模型：' + (st ? st.descriptor.name : model));
      return true;
    } catch (e) {
      toast('模型设置未保存：' + e.message);
      return false;
    } finally {
      state.modelSaving = false;
      renderModelPanel();
    }
  }

  async function resetAllModels() {
    if (state.modelSaving) return;
    state.modelSaving = true;
    try {
      const r = await fetch('/api/models', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || ('恢复失败 HTTP ' + r.status));
      state.customDraft = '';
      applyModelsPayload(d);
      onModelsChanged();
      toast('已恢复全部成员默认模型');
    } catch (e) {
      toast('恢复默认模型失败：' + e.message);
    } finally {
      state.modelSaving = false;
      renderModelPanel();
    }
  }

  async function refreshOpenCodeModels() {
    if (state.refreshingModels) return;
    state.refreshingModels = true;
    try {
      const r = await fetch('/api/models/refresh', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || ('刷新失败 HTTP ' + r.status));
      applyModelsPayload(d);
      onModelsChanged();
      const disc = state.models && state.models.agents && state.models.agents.opencode && state.models.agents.opencode.discovery;
      toast(disc && disc.source === 'cli'
        ? '已从本机 OpenCode CLI 更新免费模型目录'
        : ('未读取到 OpenCode CLI 目录，继续使用内置免费模型列表' + (disc && disc.error ? '（' + disc.error + '）' : '')));
    } catch (e) {
      toast('刷新 OpenCode 模型目录失败：' + e.message);
    } finally {
      state.refreshingModels = false;
      renderModelPanel();
    }
  }

  function submitCustomModel() {
    const input = document.getElementById('ocCustomInput');
    if (!input) return;
    const v = input.value.trim();
    if (!v) { toast('请输入自定义模型 ID，格式为 provider/model'); input.focus(); return; }
    state.customDraft = v;
    saveModel('opencode', v);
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
        const billable = id === 'doubao' || !(m.model && m.model.free);
        if (id === 'doubao') note.textContent = '消耗额度' + (m.model && typeof m.model.multiplier === 'number' ? ' · ' + m.model.multiplier.toFixed(2) + 'x' : '');
        else if (id === 'workbuddy') note.textContent = billable ? '扣积分' + (m.model && typeof m.model.multiplier === 'number' ? ' · x' + m.model.multiplier.toFixed(2) : '') : '免费模型';
        else note.textContent = billable ? '可能计费' : '免费 $0';
        note.classList.toggle('paid', billable);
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
      const pill = $('.cost-pill', card);
      if (pill) {
        let cost = m.cost, tone = m.tone;
        const am = a && a.meta;
        if (am && typeof am.modelFree === 'boolean') {
          if (id === 'opencode') { cost = am.modelFree ? '免费 · $0' : '可能计费'; tone = am.modelFree ? 'free' : 'paid'; }
          else if (id === 'doubao') { cost = '消耗额度 · ' + (am.modelNote || ''); tone = 'paid'; }
          else { cost = am.modelFree ? '免费模型 · 不扣积分' : '扣积分 · ' + (am.modelNote || ''); tone = am.modelFree ? 'free' : 'paid'; }
        }
        if (pill.textContent !== cost) pill.textContent = cost;
        pill.className = 'cost-pill ' + (tone === 'paid' ? 'paid' : 'free');
      }
      let status, phase, text = '', error = null, tools = [], files = [], elapsedText = '', costNote = '';
      if (!a) {
        status = !usable || state.selected[id] === false ? 'skipped' : 'idle';
        phase = status === 'skipped' ? (!usable ? '未安装此应用' : '本次未启用') : '等待派发';
        costNote = status === 'skipped' ? (!usable ? '未安装，未调用，不消耗额度' : '未调用，不消耗额度') : (m.idleHint + '；未调用不消耗额度');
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
  function synthModelState() {
    const run = state.run;
    const mo = state.meta.opencode || {};
    const id = (run && run.models && run.models.opencode) || (mo.model && mo.model.id) || '';
    const free = looksFree('opencode', id);
    return { id, free, name: modelDisplayName('opencode', id) || (mo.model && mo.model.name) || id || 'OpenCode' };
  }

  function renderSynth() {
    const run = state.run;
    els.synthCard.hidden = !run;
    const s = (run && run.synthesis) || { status: 'idle', text: '', error: null };
    const doneIds = run ? ORDER.filter((id) => run.agents && run.agents[id] && run.agents[id].status === 'done') : [];
    const running = !!(run && run.status === 'running');
    const ocUsable = !state.apps || appInfo('opencode').installed;
    const sm = synthModelState();
    const bill = sm.free ? '（免费）' : '（可能计费）';
    if (els.synthSubtitle) {
      els.synthSubtitle.textContent = '由 OpenCode 作为团队整合者汇总实际完成成员的结果，形成最终答复（' + sm.name + ' · ' + (sm.free ? '免费' : '可能计费') + '）';
    }
    const canSynth = !!run && !running && doneIds.length > 0 && s.status !== 'running' && ocUsable;
    els.synthBtn.disabled = !canSynth;
    let label;
    if (s.status === 'running') label = 'OpenCode 正在整合…';
    else if (running) label = '等待成员完成…';
    else if (!run) label = '让 OpenCode 整合结果' + bill;
    else if (!ocUsable) label = '需安装 OpenCode 才能整合';
    else if (s.status === 'done') label = '重新整合' + bill;
    else if (!doneIds.length) label = '没有可整合的结果';
    else label = '让 OpenCode 整合' + (doneIds.length === 3 ? '三份' : '现有') + '结果' + bill;
    els.synthBtn.textContent = label;
    els.synthBtn.title = sm.free ? '使用免费模型 ' + sm.id + ' 整合，不产生费用' : '使用模型 ' + sm.id + ' 整合，可能计费（以 OpenCode 实际账单为准）';
    els.synthCopyBtn.hidden = !(s.status === 'done' && s.text);

    let mode = 'idle';
    if (s.status === 'running') mode = 'running';
    else if (s.status === 'done') mode = 'done';
    else if (s.status === 'error') mode = 'syn-error';
    const bodyText = s.text || '';
    const sig = JSON.stringify([run ? run.id : '', mode, bodyText, s.error || '', doneIds.length, running, ocUsable, sm.id, sm.free]);
    if (els.synthBody.dataset.sig !== sig) {
      els.synthBody.dataset.sig = sig;
      els.synthBody.innerHTML = '';
      if (mode === 'idle') {
        const d = document.createElement('div'); d.className = 'synth-empty';
        if (!run) d.textContent = '';
        else if (!ocUsable) d.textContent = '整合由 OpenCode 完成；安装并登录 OpenCode 后，即可一键汇总当前结果。';
        else if (running) d.textContent = '成员们正在工作，全部完成后即可一键整合。';
        else if (doneIds.length) d.textContent = '点击右上角按钮，让 OpenCode' + (sm.free ? '' : '（' + sm.name + '，可能计费）') + ' 把 ' + doneIds.length + ' 份结果整合成最终答复。';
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
      const res = await fetch('/api/dispatch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, agents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('派发失败 HTTP ' + res.status));
      els.promptInput.value = ''; autosize();
      const notes = [];
      const dm = state.meta.doubao;
      if (agents.doubao && dm && dm.model) notes.push('豆包工作按「' + dm.model.name + '」（' + (typeof dm.model.multiplier === 'number' ? dm.model.multiplier.toFixed(2) + 'x' : '实际倍率') + '）消耗少量额度');
      const wm = state.meta.workbuddy;
      if (agents.workbuddy && wm && wm.model && !wm.model.free) notes.push('WorkBuddy 用「' + wm.model.name + '」会扣积分');
      const om = state.meta.opencode;
      if (agents.opencode && om && om.model && !om.model.free) notes.push('OpenCode 用「' + om.model.name + '」可能计费');
      if (notes.length) toast('已派发：' + notes.join('；'));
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
      const res = await fetch('/api/new', {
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

  async function fetchState() {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  }
  function applyState(data) {
    state.meta = data.meta || {}; state.order = data.order || ORDER;
    state.run = data.run || null; state.apps = data.apps || null; state.serverInfo = data.server || null;
    if (data.models) state.models = data.models;
  }
  async function resync() {
    try {
      const data = await fetchState();
      applyState(data);
      syncModelSummary();
      renderApps(); renderRun();
      if (els.modelMenu && els.modelMenu.open) renderModelPanel();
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
    els.modelMenu.addEventListener('toggle', () => {
      if (els.modelMenu.open) {
        if (els.statusMenu.open) els.statusMenu.open = false;
        renderModelPanel();
      }
    });
    els.statusMenu.addEventListener('toggle', () => {
      if (els.statusMenu.open && els.modelMenu.open) els.modelMenu.open = false;
    });
    els.modelPanel.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-model-select]');
      if (sel) saveModel(sel.dataset.modelSelect, sel.value);
    });
    els.modelPanel.addEventListener('click', (e) => {
      const reset = e.target.closest('[data-model-reset]');
      if (reset) { if (!reset.disabled) saveModel(reset.dataset.modelReset, ''); return; }
      if (e.target.closest('#modelsResetAllBtn')) { if (!e.target.closest('#modelsResetAllBtn').disabled) resetAllModels(); return; }
      if (e.target.closest('#ocCustomBtn')) { submitCustomModel(); return; }
      if (e.target.closest('#ocRefreshBtn')) { refreshOpenCodeModels(); return; }
    });
    els.modelPanel.addEventListener('keydown', (e) => {
      if (e.target && e.target.id === 'ocCustomInput' && e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault(); submitCustomModel();
      }
    });
    document.addEventListener('click', (e) => {
      if (els.statusMenu.open && !els.statusMenu.contains(e.target)) els.statusMenu.open = false;
      if (els.modelMenu.open && !els.modelMenu.contains(e.target)) els.modelMenu.open = false;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (els.modelMenu.open) { els.modelMenu.open = false; els.modelSummary.focus(); }
      if (els.statusMenu.open) { els.statusMenu.open = false; els.statusSummary.focus(); }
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
          const res = await fetch('/api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: rev.dataset.reveal }) });
          const d = await res.json().catch(() => ({}));
          if (!res.ok || !d.ok) toast(d.error || '打开文件夹失败');
        } catch { toast('打开文件夹失败'); }
      }
    });
  }

  async function init() {
    for (const id of [
      'toast', 'statusMenu', 'statusSummary', 'appStatusDot', 'appStatusText', 'appStatusList', 'recheckBtn',
      'modelMenu', 'modelSummary', 'modelCount', 'modelPanel',
      'newChatBtn', 'setupBanner', 'promptInput', 'micBtn', 'dispatchBtn', 'dispatchLabel', 'agentToggles',
      'runBadge', 'runText', 'detailsToggle', 'cards', 'synthCard', 'synthSubtitle', 'synthBtn', 'synthCopyBtn', 'synthBody', 'srvInfo',
    ]) els[id] = document.getElementById(id);
    bindEvents();
    applyDetailsMode();
    try {
      const data = await fetchState();
      applyState(data);
      buildToggles(); buildCards(); syncModelSummary(); renderModelPanel();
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
            applyState(data); buildToggles(); buildCards(); syncModelSummary(); renderModelPanel();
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

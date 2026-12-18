'use strict';
/**
 * 三人行协同台 —— 本地编排服务（零依赖，Node 24+）
 * 负责：托管页面、并行派发三位成员、SSE 实时推送、结果持久化、交付文件访问
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('./lib/config.cjs');
const opencode = require('./lib/opencode.cjs');
const doubao = require('./lib/doubao.cjs');
const workbuddy = require('./lib/workbuddy.cjs');
const { appendLog, errMsg } = require('./lib/util.cjs');

const DATA_DIR = config.dataDir;
fs.mkdirSync(DATA_DIR, { recursive: true });
const LOG_FILE = path.join(DATA_DIR, 'server.log');
const RUNTIME_FILE = path.join(DATA_DIR, 'runtime.json');
const LAST_RUN_FILE = path.join(DATA_DIR, 'last-run.json');
const log = (...args) => appendLog(LOG_FILE, '[server]', ...args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
const SERVER_STARTED = Date.now();
let PORT = config.server.basePort;

const AGENT_ORDER = ['opencode', 'doubao', 'workbuddy'];
const AGENT_META = {
  opencode: {
    id: 'opencode', name: 'OpenCode', icon: '</>', accent: '#4f46e5', soft: '#eef2ff',
    role: '总控 · 规划 · 技术方案', cost: '免费 · $0', tone: 'free',
    desc: '拆解需求、给出可执行的方案与技术建议，并在最后负责整合三份结果。',
    idleHint: '免费模型，响应最快',
  },
  doubao: {
    id: 'doubao', name: '豆包工作', icon: '豆', accent: '#1677ff', soft: '#e8f3ff',
    role: '调研 · 资料 · 内容初稿', cost: '消耗 AI 额度', tone: 'paid',
    desc: '调研资料、整理事实并产出内容初稿；每次派发都会真实调用并消耗账户 AI 额度。',
    idleHint: '调用即消耗少量额度',
  },
  workbuddy: {
    id: 'workbuddy', name: 'WorkBuddy', icon: 'WB', accent: '#0f9d6b', soft: '#e7f8f1',
    role: '办公交付 · 文件执行', cost: '免费模型 · 不扣积分', tone: 'free',
    desc: '把需求落成文档、清单、表格等可下载文件，保存在 WorkBuddy 任务工作目录里。',
    idleHint: '默认免费模型 hy4flash-free',
  },
};

// ---------------------------------------------------------------------------
// 运行状态
// ---------------------------------------------------------------------------
let currentRun = loadLastRun();
const clients = new Set();
let broadcastTimer = null;

function loadLastRun() {
  try {
    const run = JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8'));
    if (!run || !run.agents) return null;
    if (run.status === 'running') {
      for (const id of AGENT_ORDER) {
        const a = run.agents[id];
        if (a && (a.status === 'running' || a.status === 'queued')) {
          a.status = 'error'; a.error = '协同台已重启，该成员的任务中断'; a.phase = '已中断'; a.endedAt = a.endedAt || Date.now();
        }
      }
      run.status = AGENT_ORDER.some((id) => run.agents[id] && run.agents[id].enabled && run.agents[id].status === 'done') ? 'done' : 'error';
      run.finishedAt = run.finishedAt || Date.now();
    }
    if (run.synthesis && run.synthesis.status === 'running') {
      run.synthesis.status = 'error'; run.synthesis.error = '协同台已重启，整合中断';
    }
    return run;
  } catch { return null; }
}

function persistRun() {
  try {
    if (currentRun) fs.writeFileSync(LAST_RUN_FILE, JSON.stringify(currentRun, null, 1));
  } catch (e) { log('persist error', errMsg(e)); }
}

function broadcastRun() {
  if (!clients.size) return;
  let payload;
  try { payload = 'data: ' + JSON.stringify({ type: 'run', run: currentRun }) + '\n\n'; } catch { return; }
  for (const res of clients) {
    try { res.write(payload); } catch {}
  }
}

function scheduleBroadcast(immediate = false) {
  if (immediate) {
    if (broadcastTimer) { clearTimeout(broadcastTimer); broadcastTimer = null; }
    broadcastRun();
    return;
  }
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => { broadcastTimer = null; broadcastRun(); }, 70);
}

function newAgentState(id, enabled) {
  const m = AGENT_META[id];
  return {
    id, name: m.name, enabled,
    status: enabled ? 'queued' : 'skipped',
    phase: enabled ? '排队中' : '本次未启用',
    text: '', tools: [], files: [], error: null, meta: {},
    startedAt: null, endedAt: null, elapsedMs: 0,
    costNote: id === 'doubao' ? '本次调用会消耗少量豆包 AI 额度'
      : id === 'workbuddy' ? '默认使用免费模型 hy4flash-free，不扣积分'
      : '使用免费模型，费用 $0',
  };
}

function createRun(text, enabled) {
  const agents = {};
  for (const id of AGENT_ORDER) agents[id] = newAgentState(id, !!enabled[id]);
  return {
    id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    text, createdAt: Date.now(), finishedAt: null, status: 'running',
    agents, synthesis: { status: 'idle', text: '', error: null, elapsedMs: 0 },
  };
}

// ---------------------------------------------------------------------------
// 提示词：同一句话，按角色分工拆给三位成员
// ---------------------------------------------------------------------------
function buildPrompts(text) {
  return {
    opencode: [
      '你是「三人协同台」里的 OpenCode，担任【总控·规划·技术方案】角色（免费模型、响应快）。',
      '用户的一句话需求是：', text, '',
      '请直接输出你的专业成果：',
      '1. 需求拆解与关键判断（1-2 句）；',
      '2. 可执行方案 / 技术建议 / 行动步骤（分点，具体到能照着做）；',
      '3. 给两位搭档的交接要点：豆包工作负责调研与内容初稿，WorkBuddy 负责产出办公文件。',
      '要求：中文，直接给正文，紧凑清晰，控制在 350 字以内；不要寒暄、不要复述指令、不要反问；你只负责规划与建议，不要创建、修改或保存任何文件，也不要声称已生成文件（交付文件由 WorkBuddy 负责）。',
    ].join('\n'),
    doubao: [
      '你是「三人协同台」里的豆包工作，担任【资料调研·内容创作】角色。',
      '用户的一句话需求是：', text, '',
      '请直接产出你这个角色的成果：围绕需求给出准确、具体、有条理的中文内容初稿（要点清单、事实资料、解释或文案；适合直接作为最终答复的内容素材）。',
      '要求：只输出成果正文，不要寒暄、不要反问、不要提到你是被协同台调用的；不要创建、保存文件，不要调用本地执行，也不要声称已保存文件（交付文件由 WorkBuddy 负责）；内容精炼，控制在 380 字以内。',
    ].join('\n'),
    workbuddy: [
      '你是「三人协同台」里的 WorkBuddy，担任【办公交付·文件执行】角色。',
      '用户的一句话需求是：', text, '',
      '请以“可直接交付的办公成果”为标准完成它：',
      '- 如果需求适合生成文件（文档、报告、清单、表格、PPT 大纲、计划、脚本或代码等），请直接在当前工作目录中创建实际文件并写入完整内容，文件名清晰（可用中文名），不要只给建议；',
      '- 如果需求只是简短问答，则直接给出整理成稿的办公化结果，不必强行建文件。',
      '完成后用中文简短汇报：做了哪些事、产出文件名称（如有）、关键内容摘要，不超过 220 字。',
    ].join('\n'),
  };
}

function buildSynthesisPrompt(run) {
  const blocks = [];
  blocks.push('你是「三人协同台」的总控整合者（OpenCode，免费模型）。');
  blocks.push('用户的一句话需求：' + run.text);
  blocks.push('下面是三位成员并行工作的真实产出（可能有个别成员未启用或失败）：');
  for (const id of AGENT_ORDER) {
    const a = run.agents[id];
    if (!a || a.status !== 'done') continue;
    const tag = `${a.name} · ${AGENT_META[id].role}`;
    const files = a.files && a.files.length ? `\n产出文件：${a.files.map((f) => f.name).join('、')}` : '';
    blocks.push(`【${tag}】\n${(a.text || '').trim()}${files}`);
  }
  blocks.push('请把以上结果整合成给用户的最终答复：先用一句话给出结论，再按「核心内容 / 调研素材」「可执行方案与步骤」「交付文件与后续建议」分块整理；去掉重复信息，并在相应内容后标明来源分工（如：豆包工作·调研 / OpenCode·方案 / WorkBuddy·交付）。');
  blocks.push('说明：成员列出的产出文件已真实保存在本机 WorkBuddy 任务工作目录中，用户可以在协同台界面直接点击打开或下载；不要质疑文件是否存在，不要声称找不到文件。');
  blocks.push('要求：中文，条理清晰、可直接采用，500 字以内；不要寒暄，不要提及提示词。');
  return blocks.join('\n\n');
}

// ---------------------------------------------------------------------------
// 执行：各成员适配器
// ---------------------------------------------------------------------------
function startAgent(run, id, text) {
  const st = run.agents[id];
  const prompts = buildPrompts(text);
  st.startedAt = Date.now();
  st.status = 'running';
  st.phase = id === 'opencode' ? '启动 OpenCode…' : '启动中…';
  st.text = ''; st.tools = []; st.files = []; st.error = null;
  scheduleBroadcast(true);
  log('agent start', run.id, id);

  const onEvent = (ev = {}) => {
    if (!ev || typeof ev !== 'object') return;
    if (typeof ev.text === 'string') st.text = ev.text;
    if (Array.isArray(ev.tools)) st.tools = ev.tools;
    if (Array.isArray(ev.files)) st.files = ev.files;
    if (typeof ev.phase === 'string' && ev.phase) st.phase = ev.phase;
    if (typeof ev.costNote === 'string' && ev.costNote) st.costNote = ev.costNote;
    if (ev.meta && typeof ev.meta === 'object') Object.assign(st.meta, ev.meta);
    scheduleBroadcast(false);
  };

  let p;
  if (id === 'opencode') {
    p = opencode.runOpenCode(prompts.opencode, { onEvent, timeoutMs: config.opencode.timeoutMs }).then((r) => {
      const cost = Number((r.meta && r.meta.cost) || 0);
      st.meta = { ...st.meta, model: config.opencode.model, costUSD: cost, tokens: r.meta && r.meta.tokens };
      st.costNote = '免费模型 · 本次费用 $' + cost.toFixed(4);
      return r.text;
    });
  } else if (id === 'doubao') {
    p = doubao.run({ text, prompt: prompts.doubao, onEvent, timeoutMs: config.doubao.timeoutMs }).then((r) => {
      st.meta = { ...st.meta, ...(r.meta || {}) };
      st.costNote = '本次已真实调用豆包工作，消耗少量 AI 额度';
      return r.text;
    });
  } else {
    p = workbuddy.run({ text, prompt: prompts.workbuddy, onEvent, timeoutMs: config.workbuddy.timeoutMs }).then((r) => {
      st.meta = { ...st.meta, ...(r.meta || {}) };
      if (Array.isArray(r.files)) st.files = r.files;
      const used = st.meta.model || '未知';
      st.costNote = used === config.workbuddy.model
        ? '使用免费模型 ' + used + '，不扣积分'
        : '当前模型：' + used + '（非免费模型时按 WorkBuddy 规则扣积分）';
      return r.text;
    });
  }

  p.then((result) => {
    if (!result || !String(result).trim()) throw new Error('未获得文字结果');
    st.text = String(result).trim();
    st.status = 'done'; st.phase = '已完成'; st.endedAt = Date.now(); st.elapsedMs = st.endedAt - st.startedAt;
  }).catch((err) => {
    st.status = 'error'; st.phase = '执行失败'; st.error = errMsg(err);
    if (err && err.partialText && !st.text) st.text = err.partialText;
    st.endedAt = Date.now(); st.elapsedMs = st.startedAt ? st.endedAt - st.startedAt : 0;
    log('agent error', id, st.error);
  }).finally(() => {
    log('agent end', id, st.status, st.elapsedMs + 'ms');
    onRunProgress(run);
  });
}

function onRunProgress(run) {
  if (run !== currentRun) return;
  const enabled = AGENT_ORDER.map((id) => run.agents[id]).filter((a) => a && a.enabled);
  const allFinished = enabled.every((a) => a.status === 'done' || a.status === 'error' || a.status === 'skipped');
  if (allFinished && run.status === 'running') {
    run.status = enabled.every((a) => a.status === 'error') ? 'error' : 'done';
    run.finishedAt = Date.now();
    log('run finished', run.id, run.status, enabled.map((a) => a.id + ':' + a.status).join(', '));
  }
  persistRun();
  scheduleBroadcast(true);
}

async function synthesize(run) {
  run.synthesis = { status: 'running', text: '', error: null, startedAt: Date.now(), elapsedMs: 0, endedAt: null };
  persistRun();
  scheduleBroadcast(true);
  log('synthesize start', run.id);
  try {
    const res = await opencode.runOpenCode(buildSynthesisPrompt(run), {
      timeoutMs: config.opencode.timeoutMs,
      onEvent: (ev) => {
        if (ev && typeof ev.text === 'string') { run.synthesis.text = ev.text; scheduleBroadcast(false); }
      },
    });
    run.synthesis.text = res.text;
    run.synthesis.status = 'done';
  } catch (e) {
    run.synthesis.status = 'error';
    run.synthesis.error = errMsg(e);
    if (e && e.partialText) run.synthesis.text = e.partialText;
  }
  run.synthesis.endedAt = Date.now();
  run.synthesis.elapsedMs = run.synthesis.endedAt - (run.synthesis.startedAt || run.synthesis.endedAt);
  persistRun();
  scheduleBroadcast(true);
  log('synthesize end', run.synthesis.status, run.synthesis.elapsedMs + 'ms');
}

// ---------------------------------------------------------------------------
// 应用状态
// ---------------------------------------------------------------------------
let appsCache = { at: 0, value: null };
async function getAppsStatus(force = false) {
  if (!force && appsCache.value && Date.now() - appsCache.at < 1800) return appsCache.value;
  const [d, w] = await Promise.all([
    doubao.status().catch((e) => ({ key: 'doubao', name: '豆包工作', ready: false, cdp: false, page: false, process: false, error: errMsg(e) })),
    workbuddy.status().catch((e) => ({ key: 'workbuddy', name: 'WorkBuddy', ready: false, cdp: false, page: false, process: false, error: errMsg(e) })),
  ]);
  const value = {
    opencode: { key: 'opencode', name: 'OpenCode', ready: fs.existsSync(config.opencode.exe) },
    doubao: d, workbuddy: w,
  };
  appsCache = { at: Date.now(), value };
  return value;
}

// ---------------------------------------------------------------------------
// HTTP 工具
// ---------------------------------------------------------------------------
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function allowedRoots() {
  return [path.resolve(config.workbuddy.workspaceRoot), path.resolve(config.workbuddy.workBuddyHome)];
}
function isAllowedPath(p) {
  try {
    const abs = path.resolve(String(p || '')).toLowerCase();
    return allowedRoots().some((root) => {
      const r = root.toLowerCase();
      return abs === r || abs.startsWith(r + path.sep);
    });
  } catch { return false; }
}

const MIME = {
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.json': 'application/json; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.ts': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8', '.yml': 'text/plain; charset=utf-8', '.ini': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel', '.ppt': 'application/vnd.ms-powerpoint',
  '.zip': 'application/zip',
};

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------
async function handle(req, res) {
  const hostHeader = String(req.headers.host || '').toLowerCase();
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(hostHeader)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('仅允许从本机访问');
    return;
  }
  let u;
  try { u = new URL(req.url, `http://127.0.0.1:${PORT}`); } catch { res.writeHead(400); res.end(); return; }
  const p = u.pathname;

  if (p === '/api/ping') {
    return json(res, 200, { ok: true, app: 'sanrenxing-hub', port: PORT, pid: process.pid, startedAt: SERVER_STARTED });
  }

  if (p === '/api/state' && req.method === 'GET') {
    return json(res, 200, {
      run: currentRun, meta: AGENT_META, order: AGENT_ORDER,
      apps: await getAppsStatus(), server: { port: PORT, startedAt: SERVER_STARTED },
    });
  }

  if (p === '/api/apps' && req.method === 'GET') {
    return json(res, 200, { ok: true, apps: await getAppsStatus(u.searchParams.get('force') === '1') });
  }

  if (p === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1500\n\n');
    try { res.write('data: ' + JSON.stringify({ type: 'run', run: currentRun }) + '\n\n'); } catch {}
    clients.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }

  if (p === '/api/dispatch' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: errMsg(e) }); }
    const text = String(body.text || '').trim();
    if (!text) return json(res, 400, { ok: false, error: '请输入一句话需求' });
    if (text.length > 2000) return json(res, 400, { ok: false, error: '需求太长了，请控制在 2000 字以内' });
    if (currentRun && currentRun.status === 'running') return json(res, 409, { ok: false, error: '上一轮还在进行中，请等成员们完成后再派发。' });
    const flags = body.agents && typeof body.agents === 'object' ? body.agents : {};
    const enabled = {};
    for (const id of AGENT_ORDER) enabled[id] = flags[id] === undefined ? true : !!flags[id];
    if (!AGENT_ORDER.some((id) => enabled[id])) return json(res, 400, { ok: false, error: '至少勾选一位成员' });
    const run = createRun(text, enabled);
    currentRun = run;
    persistRun();
    log('dispatch', run.id, JSON.stringify(enabled), text.slice(0, 100));
    scheduleBroadcast(true);
    for (const id of AGENT_ORDER) if (enabled[id]) startAgent(run, id, text);
    return json(res, 200, { ok: true, runId: run.id });
  }

  if (p === '/api/new' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch { body = {}; }
    if (!currentRun) return json(res, 200, { ok: true });
    if (body.runId && body.runId !== currentRun.id) return json(res, 409, { ok: false, error: '结果已更新，请重试' });
    if (currentRun.status === 'running' || (currentRun.synthesis && currentRun.synthesis.status === 'running')) {
      return json(res, 409, { ok: false, error: '当前一轮还在进行中，请完成后再开启新对话' });
    }
    log('new conversation', currentRun.id);
    currentRun = null;
    try { fs.rmSync(LAST_RUN_FILE, { force: true }); } catch (e) { log('clear last-run error', errMsg(e)); }
    scheduleBroadcast(true);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/synthesize' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: errMsg(e) }); }
    const run = currentRun;
    if (!run) return json(res, 400, { ok: false, error: '还没有可整合的结果' });
    if (body.runId && body.runId !== run.id) return json(res, 409, { ok: false, error: '结果已更新，请重试' });
    if (run.status === 'running') return json(res, 409, { ok: false, error: '成员们还在工作中，请稍候' });
    if (run.synthesis.status === 'running') return json(res, 409, { ok: false, error: '正在整合中…' });
    const hasDone = AGENT_ORDER.some((id) => run.agents[id] && run.agents[id].status === 'done');
    if (!hasDone) return json(res, 400, { ok: false, error: '没有成功完成的结果可供整合' });
    synthesize(run).catch((e) => log('synthesize error', errMsg(e)));
    return json(res, 200, { ok: true });
  }

  if (p === '/api/file' && req.method === 'GET') {
    const fpath = u.searchParams.get('path') || '';
    if (!isAllowedPath(fpath)) return json(res, 403, { ok: false, error: '只允许访问 WorkBuddy 工作目录内的文件' });
    const abs = path.resolve(fpath);
    let st;
    try { st = fs.statSync(abs); } catch { return json(res, 404, { ok: false, error: '文件不存在或已被移动' }); }
    if (!st.isFile()) return json(res, 404, { ok: false, error: '不是文件' });
    const ext = path.extname(abs).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const inline = mime.startsWith('text/') || mime.startsWith('image/') || mime === 'application/pdf' || mime === 'application/json' || mime === 'application/xml';
    const fname = encodeURIComponent(path.basename(abs));
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': st.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${fname}`,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(abs).on('error', () => { try { res.end(); } catch {} }).pipe(res);
    return;
  }

  if (p === '/api/reveal' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: errMsg(e) }); }
    const fpath = String(body.path || '');
    if (!isAllowedPath(fpath)) return json(res, 403, { ok: false, error: '只允许操作 WorkBuddy 工作目录内的文件' });
    const abs = path.resolve(fpath);
    if (!fs.existsSync(abs)) return json(res, 404, { ok: false, error: '文件不存在' });
    try {
      const child = spawn('explorer.exe', ['/select,', abs], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch (e) { return json(res, 500, { ok: false, error: '无法打开资源管理器：' + errMsg(e) }); }
    return json(res, 200, { ok: true });
  }

  if (STATIC[p] && req.method === 'GET') {
    const [file, type] = STATIC[p];
    try {
      const buf = fs.readFileSync(path.join(config.hubDir, file));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(buf);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('未找到文件：' + file);
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
}

// ---------------------------------------------------------------------------
// 启动（自动寻找可用端口）
// ---------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    log('handle error', errMsg(e));
    try { if (!res.headersSent) json(res, 500, { ok: false, error: '服务器内部错误：' + errMsg(e) }); else res.end(); } catch {}
  });
});

let tries = 0;
server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE' && tries < config.server.maxPortTries) {
    tries++;
    PORT = config.server.basePort + tries;
    server.listen(PORT, '127.0.0.1');
  } else {
    log('server error', errMsg(e));
    process.exit(1);
  }
});

server.on('listening', () => {
  const runtime = { port: PORT, pid: process.pid, url: `http://127.0.0.1:${PORT}/`, startedAt: SERVER_STARTED, app: 'sanrenxing-hub' };
  try { fs.writeFileSync(RUNTIME_FILE, JSON.stringify(runtime, null, 1)); } catch {}
  log('listening on http://127.0.0.1:' + PORT + ' (pid ' + process.pid + ')');
});

server.listen(config.server.basePort, '127.0.0.1');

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
const models = require('./lib/models.cjs');
const { TEAM_ROLES, buildPrompts, buildSynthesisPrompt } = require('./lib/prompts.cjs');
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
    role: TEAM_ROLES.opencode.role, cost: '免费 · $0', tone: 'free',
    desc: '团队的规划者：拆解需求、给出可执行的方案与技术建议，并在最后汇总成员结果、形成最终答复。',
    idleHint: '免费模型，响应最快',
  },
  doubao: {
    id: 'doubao', name: '豆包工作', icon: '豆', accent: '#1677ff', soft: '#e8f3ff',
    role: TEAM_ROLES.doubao.role, cost: '消耗 AI 额度', tone: 'paid',
    desc: '团队的调研与内容担当：整理资料与事实、产出内容初稿；每次派发都会真实调用并消耗账户 AI 额度。',
    idleHint: '调用即消耗少量额度',
  },
  workbuddy: {
    id: 'workbuddy', name: 'WorkBuddy', icon: 'WB', accent: '#0f9d6b', soft: '#e7f8f1',
    role: TEAM_ROLES.workbuddy.role, cost: '免费模型 · 不扣积分', tone: 'free',
    desc: '团队的交付担当：把需求落成文档、清单、表格等可下载文件，保存在 WorkBuddy 任务工作目录里。',
    idleHint: '默认免费模型 hy4flash-free',
  },
};

function multLabel(agent, d) {
  if (!d || typeof d.multiplier !== 'number') return d && d.note ? d.note : '';
  return agent === 'workbuddy' ? 'x' + d.multiplier.toFixed(2) : d.multiplier.toFixed(2) + 'x';
}

/** 按当前（或派发时快照的）模型生成界面用 meta，费用标签与提示随模型动态变化 */
function buildMeta(sel) {
  const snap = sel || models.snapshot();
  const out = {};
  for (const id of AGENT_ORDER) {
    const base = AGENT_META[id];
    const d = models.describe(id, snap[id]);
    let cost, tone, idleHint;
    if (id === 'opencode') {
      tone = d.free ? 'free' : 'paid';
      cost = d.free ? '免费 · $0' : '可能计费';
      idleHint = d.free ? '免费模型，响应最快' : '当前模型可能计费，以 OpenCode 实际账单为准';
    } else if (id === 'doubao') {
      tone = 'paid';
      cost = '消耗额度 · ' + multLabel(id, d);
      idleHint = '调用即按 ' + multLabel(id, d) + ' 消耗少量额度';
    } else {
      tone = d.free ? 'free' : 'paid';
      cost = d.free ? '免费模型 · 不扣积分' : '扣积分 · ' + multLabel(id, d);
      idleHint = d.free ? '当前免费模型 ' + d.id + '，不扣积分' : '当前模型 ' + d.name + '（' + multLabel(id, d) + '）会扣积分';
    }
    out[id] = {
      ...base, cost, tone, idleHint,
      model: { id: d.id, name: d.name, free: !!d.free, multiplier: d.multiplier, note: d.note, tag: d.tag || null },
    };
  }
  return out;
}

function enabledMapOf(run) {
  const out = {};
  for (const id of AGENT_ORDER) out[id] = !!(run && run.agents && run.agents[id] && run.agents[id].enabled);
  return out;
}

/** 本轮使用的模型：优先派发时的快照，旧记录或缺失时回落到当前设置 */
function runModels(run) {
  const cur = models.snapshot();
  const saved = run && run.models && typeof run.models === 'object' ? run.models : {};
  const out = {};
  for (const id of AGENT_ORDER) {
    const cand = typeof saved[id] === 'string' && saved[id].trim() ? saved[id].trim() : '';
    out[id] = cand ? models.describe(id, cand).id : cur[id];
  }
  return out;
}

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

function newAgentState(id, enabled, sel) {
  const m = AGENT_META[id];
  const d = models.describe(id, sel ? sel[id] : models.snapshot()[id]);
  let costNote;
  if (id === 'doubao') costNote = `本次按「${d.name}」（${multLabel(id, d)}）真实调用，会消耗少量豆包 AI 额度`;
  else if (id === 'workbuddy') costNote = d.free
    ? `使用免费模型 ${d.id}，不扣积分`
    : `使用模型「${d.name}」（${multLabel(id, d)}），会按 WorkBuddy 规则扣积分`;
  else costNote = d.free ? '使用免费模型，费用 $0' : `使用模型「${d.name}」可能计费，以 OpenCode 实际账单为准`;
  return {
    id, name: m.name, enabled,
    status: enabled ? 'queued' : 'skipped',
    phase: enabled ? '排队中' : '本次未启用',
    text: '', tools: [], files: [], error: null,
    meta: { model: d.id, modelName: d.name, modelFree: !!d.free, modelNote: multLabel(id, d) },
    startedAt: null, endedAt: null, elapsedMs: 0,
    costNote,
  };
}

function createRun(text, enabled, sel) {
  const snap = sel || models.snapshot();
  const agents = {};
  for (const id of AGENT_ORDER) agents[id] = newAgentState(id, !!enabled[id], snap);
  return {
    id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    text, createdAt: Date.now(), finishedAt: null, status: 'running',
    models: { ...snap },
    agents, synthesis: { status: 'idle', text: '', error: null, elapsedMs: 0, model: null },
  };
}

// ---------------------------------------------------------------------------
// 执行：各成员适配器（提示词见 lib/prompts.cjs，团队章程与名册动态生成）
// ---------------------------------------------------------------------------
function startAgent(run, id, text) {
  const st = run.agents[id];
  const sel = runModels(run);
  const targetModel = sel[id];
  const prompts = buildPrompts(text, enabledMapOf(run), sel);
  const meta = buildMeta(sel);
  const mlabel = multLabel(id, models.describe(id, targetModel));
  st.startedAt = Date.now();
  st.status = 'running';
  st.phase = id === 'opencode' ? '启动 OpenCode…' : '启动中…';
  st.text = ''; st.tools = []; st.files = []; st.error = null;
  st.meta = { ...st.meta, model: targetModel, modelName: meta[id].model.name, modelFree: meta[id].model.free, modelNote: mlabel };
  scheduleBroadcast(true);
  log('agent start', run.id, id, 'model=' + targetModel);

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
    p = opencode.runOpenCode(prompts.opencode, { onEvent, timeoutMs: config.opencode.timeoutMs, model: targetModel }).then((r) => {
      const cost = Number((r.meta && r.meta.cost) || 0);
      const used = (r.meta && r.meta.model) || targetModel;
      const d = models.describe('opencode', used);
      st.meta = { ...st.meta, model: used, costUSD: cost, tokens: r.meta && r.meta.tokens };
      st.costNote = d.free
        ? '免费模型 · 本次费用 $' + cost.toFixed(4)
        : `模型「${d.name}」可能计费 · 本次报告费用 $${cost.toFixed(4)}（以 OpenCode 实际账单为准）`;
      return r.text;
    });
  } else if (id === 'doubao') {
    p = doubao.run({ text, prompt: prompts.doubao, onEvent, timeoutMs: config.doubao.timeoutMs, model: targetModel }).then((r) => {
      st.meta = { ...st.meta, ...(r.meta || {}) };
      const used = st.meta.model || targetModel;
      const d = models.describe('doubao', used);
      st.costNote = `本次已真实调用豆包工作「${d.name}」（${multLabel('doubao', d)}），消耗少量 AI 额度`;
      return r.text;
    });
  } else {
    p = workbuddy.run({ text, prompt: prompts.workbuddy, onEvent, timeoutMs: config.workbuddy.timeoutMs, model: targetModel }).then((r) => {
      st.meta = { ...st.meta, ...(r.meta || {}) };
      if (Array.isArray(r.files)) st.files = r.files;
      const used = st.meta.model || targetModel;
      const d = models.describe('workbuddy', used);
      st.costNote = d.free
        ? '使用免费模型 ' + used + '，不扣积分'
        : `当前模型：${used}（${multLabel('workbuddy', d)}，按 WorkBuddy 规则扣积分）`;
      return r.text;
    });
  }

  p.then((result) => {
    if (!result || !String(result).trim()) throw new Error('未获得文字结果');
    st.text = String(result).trim();
    st.status = 'done'; st.phase = '已完成'; st.endedAt = Date.now(); st.elapsedMs = st.endedAt - st.startedAt;
  }).catch((err) => {
    st.status = 'error'; st.phase = '执行失败'; st.error = errMsg(err);
    if (err && err.notSent) st.costNote = '发送前已中止，本次未消耗 AI 额度';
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
  const sel = runModels(run);
  const model = sel.opencode;
  run.synthesis = { status: 'running', text: '', error: null, startedAt: Date.now(), elapsedMs: 0, endedAt: null, model };
  persistRun();
  scheduleBroadcast(true);
  log('synthesize start', run.id, 'model=' + model);
  try {
    const res = await opencode.runOpenCode(buildSynthesisPrompt(run, sel), {
      timeoutMs: config.opencode.timeoutMs,
      model,
      onEvent: (ev) => {
        if (ev && typeof ev.text === 'string') { run.synthesis.text = ev.text; scheduleBroadcast(false); }
      },
    });
    run.synthesis.text = res.text;
    run.synthesis.model = (res.meta && res.meta.model) || model;
    run.synthesis.costUSD = Number((res.meta && res.meta.cost) || 0);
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
      run: currentRun, meta: buildMeta(), order: AGENT_ORDER, models: models.getState(),
      apps: await getAppsStatus(), server: { port: PORT, startedAt: SERVER_STARTED },
    });
  }

  if (p === '/api/models' && req.method === 'GET') {
    return json(res, 200, { ...models.getState(), meta: buildMeta() });
  }

  if (p === '/api/models' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: errMsg(e) }); }
    try {
      const state = body && body.reset === true
        ? models.resetAll()
        : models.setSelection(body && body.agent, body && body.model);
      log('models update', JSON.stringify({ reset: !!(body && body.reset === true), agent: body && body.agent, model: body && body.model }));
      return json(res, 200, { ...state, meta: buildMeta() });
    } catch (e) {
      return json(res, e && e.status ? e.status : 400, { ok: false, error: errMsg(e) });
    }
  }

  if (p === '/api/models/refresh' && req.method === 'POST') {
    await models.refreshOpenCode(true);
    return json(res, 200, { ...models.getState(), meta: buildMeta() });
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
  // 启动时只读刷新一次 OpenCode 模型目录（执行 opencode-cli models，不触发推理）
  models.refreshOpenCode().catch(() => {});
});

server.listen(config.server.basePort, '127.0.0.1');

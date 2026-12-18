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
    idleHint: '默认免费模型 ' + config.workbuddy.model,
  },
};

// 每位成员的模型能力说明：programmatic=false 的项不会做假开关，只给出人工替代方式
const MODEL_DOC = {
  opencode: {
    programmatic: true,
    mechanism: '派发时以 opencode run -m <模型ID> 传入，同时写入配置文件的 opencode.model。',
  },
  doubao: {
    programmatic: false,
    mechanism: '豆包工作是网页端应用，官方没有可编程的模型切换接口；协同台也不会去模拟点击它的模型选择器（避免依赖第三方界面 DOM）。',
    alternative: '在豆包工作窗口里手动选择模型，协同台下一次派发会沿用该窗口当前模型；本项仅记录说明，不会自动切换。',
  },
  workbuddy: {
    programmatic: true,
    mechanism: '连接 WorkBuddy ACP 网关后调用 session/set_config_option（configId=model）切换；模型 ID 不在 WorkBuddy 可用列表时保持原模型并写入日志。',
  },
};

/** 下发给前端的模型配置状态 */
function buildModels() {
  const wb = currentRun && currentRun.agents && currentRun.agents.workbuddy;
  const available = (wb && wb.meta && Array.isArray(wb.meta.availableModels)) ? wb.meta.availableModels : [];
  const current = {
    opencode: config.opencode.model,
    doubao: config.doubao.model,
    workbuddy: config.workbuddy.model,
  };
  const out = {};
  for (const id of AGENT_ORDER) {
    const doc = MODEL_DOC[id];
    out[id] = {
      agent: id,
      name: AGENT_META[id].name,
      model: current[id],
      defaultModel: config.MODEL_DEFAULTS[id],
      programmatic: doc.programmatic,
      editable: doc.programmatic,
      envLocked: !!config.MODEL_ENV_LOCK[id],
      mechanism: doc.mechanism,
      alternative: doc.alternative || '',
      options: id === 'workbuddy' ? available : [],
    };
  }
  out.configFile = config.modelsFile;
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
    try { res.write(payload); } catch { clients.delete(res); }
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
      : id === 'workbuddy' ? '默认使用免费模型 ' + config.workbuddy.model + '，不扣积分'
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
// 提示词：同一句话，按角色分工拆给三位成员；每位成员都知道自己在一个团队里
// ---------------------------------------------------------------------------
const TEAM = {
  opencode: { name: 'OpenCode', role: '总控 · 规划 · 技术方案', good: '拆解需求、做技术判断、给出可执行方案与步骤' },
  doubao: { name: '豆包工作', role: '调研 · 资料 · 内容初稿', good: '资料调研、事实核对、写中文内容与文案初稿' },
  workbuddy: { name: 'WorkBuddy', role: '办公交付 · 文件执行', good: '把成果落成文档、清单、表格等可下载文件' },
};

/** 给某位成员的团队上下文：其余成员是谁、各自擅长什么、如何交接与互补 */
function teamContext(selfId) {
  const me = TEAM[selfId];
  const mates = Object.entries(TEAM).filter(([id]) => id !== selfId);
  return [
    '【团队上下文】你所在的「三人行协同台」是一个三人小组：同一条用户需求会被同时派发给三位成员并行开工，最后由 OpenCode 把三份结果汇总成一份答复。',
    `你的身份：${me.name}，角色【${me.role}】，最擅长${me.good}。`,
    '另外两位成员（正在和你并行处理同一条需求）：',
    ...mates.map(([, t]) => `· ${t.name} —— ${t.role}：${t.good}；`),
    `协作与互补：只做你角色最擅长的那一段，把其余部分留给 ${mates.map(([, t]) => t.name).join('、')}；不要重复他们的工作，也不要声称替他们完成了产出。`,
    '交接方式：结尾用一句话说明你这段结果可以怎么被搭档继续使用（例如“调研结论可直接作为 WorkBuddy 写文件的素材”）。',
  ].join('\n');
}

function buildPrompts(text) {
  return {
    opencode: [
      teamContext('opencode'),
      '',
      '你是这个小组里唯一负责最终整合的人：除了自己这一段，还要在整合阶段把三方结果汇总。',
      '用户的一句话需求是：', text, '',
      '请直接输出你的专业成果：',
      '1. 需求拆解与关键判断（1-2 句）；',
      '2. 可执行方案 / 技术建议 / 行动步骤（分点，具体到能照着做）；',
      '3. 给两位搭档的交接要点：豆包工作负责调研与内容初稿，WorkBuddy 负责产出办公文件；',
      '4. 一句话说明你期望整合时如何合并三份结果（谁出事实、谁出方案、谁出交付文件）。',
      '要求：中文，直接给正文，紧凑清晰，控制在 400 字以内；不要寒暄、不要复述指令、不要反问；你只负责规划与建议，不要创建、修改或保存任何文件，也不要声称已生成文件（交付文件由 WorkBuddy 负责）。',
    ].join('\n'),
    doubao: [
      teamContext('doubao'),
      '',
      '用户的一句话需求是：', text, '',
      '请直接产出你这个角色的成果：围绕需求给出准确、具体、有条理的中文内容初稿（要点清单、事实资料、解释或文案；适合直接作为最终答复的内容素材）。',
      '如果某部分更适合 OpenCode 出方案、或更适合 WorkBuddy 落成文件，用一句话指出来即可，不要替他们完成。',
      '要求：只输出成果正文，不要寒暄、不要反问、不要提到你是被协同台调用的；不要创建、保存文件，不要调用本地执行，也不要声称已保存文件（交付文件由 WorkBuddy 负责）；内容精炼，控制在 400 字以内。',
    ].join('\n'),
    workbuddy: [
      teamContext('workbuddy'),
      '',
      '用户的一句话需求是：', text, '',
      '请以“可直接交付的办公成果”为标准完成它：',
      '- 如果需求适合生成文件（文档、报告、清单、表格、PPT 大纲、计划、脚本或代码等），请直接在当前工作目录中创建实际文件并写入完整内容，文件名清晰（可用中文名），不要只给建议；',
      '- 如果需求只是简短问答，则直接给出整理成稿的办公化结果，不必强行建文件。',
      '说明：同组的 OpenCode 正在出方案、豆包工作正在出调研素材，你不必重复他们的内容，专注把可交付物做出来。',
      '完成后用中文简短汇报：做了哪些事、产出文件名称（如有）、关键内容摘要，不超过 240 字。',
    ].join('\n'),
  };
}

function buildSynthesisPrompt(run) {
  const blocks = [];
  blocks.push('你是「三人行协同台」的总控整合者（OpenCode，免费模型），负责把三人小组的并行产出汇总成一份终稿。');
  blocks.push('团队分工：OpenCode —— 总控 · 规划 · 技术方案；豆包工作 —— 调研 · 资料 · 内容初稿；WorkBuddy —— 办公交付 · 文件执行。三份结果是同一条需求的不同侧面，互为补充，不是互相竞争的备选答案。');
  blocks.push('用户的一句话需求：' + run.text);
  blocks.push('下面是三位成员并行工作的真实产出（可能有个别成员未启用或失败）：');
  for (const id of AGENT_ORDER) {
    const a = run.agents[id];
    if (!a || a.status !== 'done') continue;
    const tag = `${a.name} · ${AGENT_META[id].role}`;
    const files = a.files && a.files.length ? `\n产出文件：${a.files.map((f) => f.name).join('、')}` : '';
    blocks.push(`【${tag}】\n${(a.text || '').trim()}${files}`);
  }
  blocks.push('整合要求：先用一句话给出结论，再按「核心内容 / 调研素材」「可执行方案与步骤」「交付文件与后续建议」分块整理；每块优先采用最擅长该块的成员的内容（事实与素材取豆包工作、方案与判断取 OpenCode、文件与交付物取 WorkBuddy），去掉重复信息，并在相应内容后标明来源分工（如：豆包工作·调研 / OpenCode·方案 / WorkBuddy·交付）。');
  blocks.push('如果某位成员未启用或失败，就用其余成员的结果补齐，并在相应位置说明缺少哪一部分，不要编造该成员的产出。');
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
    const model = config.opencode.model;
    st.meta = { ...st.meta, model };
    p = opencode.runOpenCode(prompts.opencode, { onEvent, timeoutMs: config.opencode.timeoutMs, model }).then((r) => {
      const cost = Number((r.meta && r.meta.cost) || 0);
      st.meta = { ...st.meta, model: (r.meta && r.meta.model) || model, costUSD: cost, tokens: r.meta && r.meta.tokens };
      st.costNote = '模型 ' + st.meta.model + ' · 本次费用 $' + cost.toFixed(4);
      return r.text;
    });
  } else if (id === 'doubao') {
    st.meta = { ...st.meta, model: config.doubao.model };
    p = doubao.run({ text, prompt: prompts.doubao, onEvent, timeoutMs: config.doubao.timeoutMs }).then((r) => {
      st.meta = { ...st.meta, ...(r.meta || {}) };
      st.costNote = '本次已真实调用豆包工作，消耗少量 AI 额度（模型跟随豆包工作窗口内的手动选择）';
      return r.text;
    });
  } else {
    st.meta = { ...st.meta, model: config.workbuddy.model };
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

// ---------------------------------------------------------------------------
// 安全：统一响应头 + 请求来源校验（仅本机同源页面可调用 /api）
// ---------------------------------------------------------------------------
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function applySecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    try { res.setHeader(k, v); } catch {}
  }
}

/** Origin 若存在必须是本机同端口；Sec-Fetch-Site 若存在必须是 same-origin / none */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (origin) {
    let o;
    try { o = new URL(origin); } catch { return false; }
    if (o.protocol !== 'http:') return false;
    if (o.hostname !== '127.0.0.1' && o.hostname !== 'localhost') return false;
    if (Number(o.port || 80) !== PORT) return false;
  }
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

/** 状态变更请求额外要求统一自定义头（EventSource 无法设置头，故仅对非 GET 生效） */
function requiresHubHeader(method) {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

function allowedRoots() {
  // 只允许 WorkBuddy 任务工作目录（~/WorkBuddy 下的时间戳任务文件夹），
  // 不再暴露整个 ~/.workbuddy（内含会话、记忆与凭据类文件）。
  return [path.resolve(config.workbuddy.workspaceRoot)];
}
function isAllowedPath(p) {
  try {
    const abs = path.resolve(String(p || ''));
    // 任何一段以 . 开头（如 .workbuddy / .git / .env）都不允许通过 HTTP 读取
    if (abs.split(path.sep).some((seg) => seg.startsWith('.'))) return false;
    const lower = abs.toLowerCase();
    return allowedRoots().some((root) => {
      const r = root.toLowerCase();
      return lower === r || lower.startsWith(r + path.sep);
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

// 这些扩展名一律强制下载，避免 AI 生成的 HTML/SVG 以同源页面身份在浏览器里执行
const FORCE_ATTACHMENT = new Set(['.html', '.htm', '.xhtml', '.svg', '.xml', '.xsl', '.xslt']);
// 内联展示的文本类文件加 CSP sandbox，禁止脚本与外部资源
const INLINE_SANDBOX_CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'";

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------
async function handle(req, res) {
  applySecurityHeaders(res);
  const hostHeader = String(req.headers.host || '').toLowerCase();
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(hostHeader)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('仅允许从本机访问');
    return;
  }
  let u;
  try { u = new URL(req.url, `http://127.0.0.1:${PORT}`); } catch { res.writeHead(400); res.end(); return; }
  const p = u.pathname;

  // 本地接口来源校验：跨站页面既不能携带自定义头，Origin/Sec-Fetch-Site 也会被拦住
  if (p.startsWith('/api/')) {
    if (!originAllowed(req)) return json(res, 403, { ok: false, error: '请求来源不被允许：仅限本机同源页面调用' });
    if (requiresHubHeader(req.method) && req.headers['x-hub-request'] !== '1') {
      return json(res, 403, { ok: false, error: '缺少本地请求标记头 X-Hub-Request' });
    }
  }

  if (p === '/api/ping') {
    return json(res, 200, { ok: true, app: 'sanrenxing-hub', port: PORT, pid: process.pid, startedAt: SERVER_STARTED });
  }

  if (p === '/api/state' && req.method === 'GET') {
    return json(res, 200, {
      run: currentRun, meta: AGENT_META, order: AGENT_ORDER, models: buildModels(),
      apps: await getAppsStatus(), server: { port: PORT, startedAt: SERVER_STARTED, version: config.VERSION },
    });
  }

  if (p === '/api/models' && req.method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: errMsg(e) }); }
    try {
      if (body.reset === true) {
        const r = config.resetModels();
        log('models reset', r.file);
      } else {
        const patch = {};
        for (const id of AGENT_ORDER) if (typeof body[id] === 'string') patch[id] = body[id];
        if (!Object.keys(patch).length) return json(res, 400, { ok: false, error: '没有需要保存的模型配置' });
        const r = config.saveModels(patch);
        log('models saved', r.file, JSON.stringify(r.applied));
      }
    } catch (e) {
      return json(res, 400, { ok: false, error: errMsg(e) });
    }
    return json(res, 200, { ok: true, models: buildModels() });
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
    const ping = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { clearInterval(ping); clients.delete(res); }
    }, 15000);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(ping);
      clients.delete(res);
    };
    res.on('error', (e) => { log('sse client error', errMsg(e)); cleanup(); try { res.end(); } catch {} });
    res.on('close', cleanup);
    req.on('close', cleanup);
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
    const forceAttach = FORCE_ATTACHMENT.has(ext);
    const inline = !forceAttach && (mime.startsWith('text/') || mime.startsWith('image/') || mime === 'application/pdf' || mime === 'application/json' || mime === 'application/xml');
    const sandboxed = inline && (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml');
    const fname = encodeURIComponent(path.basename(abs));
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': st.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${fname}`,
      'Cache-Control': 'no-store',
      ...(sandboxed ? { 'Content-Security-Policy': INLINE_SANDBOX_CSP } : {}),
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
// 进程兜底：未捕获异常记录后优雅退出，避免半死状态占着端口
// ---------------------------------------------------------------------------
let exiting = false;
function fatal(kind, err) {
  if (exiting) return;
  exiting = true;
  const stack = err && err.stack ? String(err.stack).slice(0, 1500) : '';
  log('fatal ' + kind, errMsg(err), stack);
  try { for (const res of clients) { try { res.end(); } catch {} } } catch {}
  try {
    const rt = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8'));
    if (rt && rt.pid === process.pid) fs.rmSync(RUNTIME_FILE, { force: true });
  } catch {}
  setTimeout(() => process.exit(1), 120);
}
process.on('uncaughtException', (e) => fatal('uncaughtException', e));
process.on('unhandledRejection', (e) => fatal('unhandledRejection', e));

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

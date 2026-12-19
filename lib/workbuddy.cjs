'use strict';
/**
 * WorkBuddy 适配器：ACP JSON-RPC（真实执行，支持工具调用与文件产出）
 *  - 优先走界面当前任务会话（最新鲜的 task gateway）→ 结果同步显示在 WorkBuddy 窗口
 *  - 冷启动无任务时，通过界面发一条种子消息创建新任务，再走 ACP
 *  - 极少数失败情况回退到 host runtime 的 session/new
 *  - 默认把模型切到免费的 hy4flash-free，也支持按本轮设置切换并校验（不可用则发送前中止）
 */
const fs = require('fs');
const path = require('path');
const config = require('./config.cjs');
const models = require('./models.cjs');
const { makeAcp } = require('./acp.cjs');
const ui = require('./workbuddy-ui.cjs');
const { sleep, errMsg } = require('./util.cjs');

const WB = config.workbuddy;
const log = ui.log;
const CLIENT_INFO = { name: 'sanrenxing-hub', version: config.VERSION };
const CAPS = { _meta: { 'codebuddy.ai': { question: false, promptSuggestion: false } } };
const PHASE_MAP = {
  preparing: '准备中', model_requesting: '思考中', model_streaming: '生成回复中', model_done: '整理结果中',
};

function parsePort(url) {
  try { return new URL(url).port; } catch { return ''; }
}

function tagErr(err, stage) {
  const e = err instanceof Error ? err : new Error(String(err));
  e.stage = stage;
  return e;
}

function collectFileHint(u, set) {
  const add = (v) => { if (typeof v === 'string' && v.trim() && v.length < 500) set.add(v.trim()); };
  const ri = u.rawInput;
  if (ri && typeof ri === 'object' && !Array.isArray(ri)) {
    add(ri.file_path); add(ri.path); add(ri.target_file); add(ri.absolute_path); add(ri.filename);
  }
  if (Array.isArray(u.locations)) for (const loc of u.locations) if (loc) add(loc.path || decodeURIComponentSafe(loc.uri));
  if (Array.isArray(u.content)) for (const c of u.content) {
    if (!c) continue;
    add(c.path);
    if (c.content && typeof c.content === 'object') add(c.content.path || c.content.file_path);
  }
}
function decodeURIComponentSafe(s) {
  if (typeof s !== 'string') return '';
  if (!s.startsWith('file://')) return s;
  try { return decodeURIComponent(s.replace(/^file:\/\/\/?/, '')); } catch { return s; }
}

function isAllowedFile(p) {
  try {
    const abs = path.resolve(p).toLowerCase();
    return [WB.workspaceRoot, WB.workBuddyHome].some((root) => {
      const r = path.resolve(root).toLowerCase();
      return abs === r || abs.startsWith(r + path.sep);
    });
  } catch { return false; }
}

async function connectAcp(session) {
  const port = parsePort(session.url);
  if (!port) throw tagErr(new Error('WorkBuddy 会话地址无效：' + session.url), 'connect');
  const acp = makeAcp(port, { onLog: (m) => log(m) });
  let lastErr = null;
  for (let i = 0; i < 10; i++) {
    try { await acp.connect(); lastErr = null; break; } catch (e) { lastErr = e; await sleep(500); }
  }
  if (lastErr) { try { acp.close(); } catch {} throw tagErr(new Error('连接 WorkBuddy 网关失败：' + errMsg(lastErr)), 'connect'); }
  try {
    await acp.request('initialize', { protocolVersion: 1, clientInfo: CLIENT_INFO, clientCapabilities: CAPS }, 15000);
  } catch (e) {
    acp.close();
    throw tagErr(new Error('WorkBuddy ACP 初始化失败：' + errMsg(e)), 'connect');
  }
  return acp;
}

/** 已连接并已建立/载入会话后：发 prompt、流式收集回复与工具调用、扫描交付文件 */
async function promptCore(acp, { sessionId, cwd, prompt, timeoutMs, onEvent, taskSession }) {
  const tools = [];
  const fileHints = new Set();
  let text = '';
  let collecting = false;
  let currentPhase = '思考中';

  const off = acp.onUpdate((params) => {
    if (params.sessionId && params.sessionId !== sessionId) return;
    if (!collecting) return;
    const u = params.update || {};
    const kind = u.sessionUpdate;
    if (kind === 'agent_message_chunk') {
      const content = u.content || {};
      if (content.type === 'text' && typeof content.text === 'string') {
        text += content.text;
        onEvent({ phase: currentPhase, text: text.trim(), tools: tools.map((t) => ({ ...t })) });
      }
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      const id = u.toolCallId || u.id || ('tool-' + tools.length);
      let tool = tools.find((t) => t.id === id);
      if (!tool) { tool = { id, title: u.title || '工具调用', status: u.status || 'in_progress' }; tools.push(tool); }
      if (u.title) tool.title = u.title;
      if (u.status) tool.status = u.status;
      if (u.kind) tool.kind = u.kind;
      collectFileHint(u, fileHints);
      const doneTool = tool.status === 'completed' || tool.status === 'failed';
      onEvent({ phase: doneTool ? '整理结果中' : ('执行：' + tool.title), text: text.trim(), tools: tools.map((t) => ({ ...t })) });
    } else if (kind === 'session_info_update') {
      const meta = u._meta || {};
      const phase = meta['codebuddy.ai/agentPhase'] && meta['codebuddy.ai/agentPhase'].phase;
      if (phase && PHASE_MAP[phase] && PHASE_MAP[phase] !== currentPhase) {
        currentPhase = PHASE_MAP[phase];
        onEvent({ phase: currentPhase });
      }
    }
  });

  await sleep(150);
  const t0 = Date.now();
  onEvent({ phase: '已提交任务，等待 WorkBuddy…' });
  collecting = true;
  let result;
  try {
    result = await acp.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] }, timeoutMs);
  } catch (e) {
    collecting = false;
    off();
    try { await acp.notify('session/cancel', { sessionId }); } catch {}
    const err = tagErr(new Error(errMsg(e)), 'prompt');
    err.partialText = text.trim();
    throw err;
  }
  await sleep(220);
  collecting = false;
  off();

  const finalText = text.trim();
  const stopReason = result && result.stopReason;
  if (!finalText) {
    const msg = stopReason && stopReason !== 'end_turn' ? ('WorkBuddy 未正常结束（stopReason=' + stopReason + '）') : 'WorkBuddy 执行完成，但没有返回文字结果';
    const err = tagErr(new Error(msg), 'prompt');
    err.partialText = '';
    throw err;
  }

  const files = [];
  const seen = new Set();
  const pushFile = (p, requireRecent) => {
    try {
      const abs = path.resolve(p);
      const key = abs.toLowerCase();
      if (seen.has(key)) return;
      // 过滤内部目录（如 .workbuddy 记忆文件、node_modules 等），只把真正的交付物展示给用户
      if (abs.split(path.sep).some((seg) => seg === '.workbuddy' || seg === '.git' || seg === 'node_modules' || seg === '__pycache__')) return;
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size <= 0) return;
      if (requireRecent && st.mtimeMs < t0 - 1500) return;
      seen.add(key);
      files.push({ path: abs, name: path.basename(abs), size: st.size, mtimeMs: st.mtimeMs });
    } catch {}
  };
  if (taskSession && taskSession.cwd) {
    for (const f of ui.scanWorkspaceFiles(taskSession.cwd, t0 - 1500)) pushFile(f.path, false);
  }
  let base = cwd || (taskSession && taskSession.cwd) || WB.workBuddyHome;
  for (const hint of fileHints) {
    let abs = hint;
    if (!path.isAbsolute(abs)) abs = path.resolve(base, abs);
    if (isAllowedFile(abs)) pushFile(abs, true);
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  return {
    text: finalText,
    files: files.slice(0, 20),
    meta: {
      stopReason: stopReason || 'end_turn',
      elapsedMs: Date.now() - t0,
      sessionId,
      cwd: base,
      filesCount: files.length,
    },
  };
}

/**
 * 在发送任务前把会话切到本轮选定的模型。
 * 目标模型不在 WorkBuddy 可用列表或切换失败时直接抛错，绝不带着错误模型发送任务（避免误扣积分）。
 */
function readCurrentModel(obj) {
  const opts = obj && Array.isArray(obj.configOptions) ? obj.configOptions : [];
  const opt = opts.find((o) => o && (o.id === 'model' || o.configId === 'model'));
  return (opt && opt.currentValue) || (obj && obj.models && obj.models.currentModelId) || '';
}

async function pickModel(acp, sessionId, loaded, onEvent, targetModel) {
  const md = (loaded && loaded.models) || {};
  let model = readCurrentModel(loaded) || md.currentModelId || 'unknown';
  const avail = Array.isArray(md.availableModels) ? md.availableModels : [];
  const want = String(targetModel || '').trim();
  if (want && want !== model) {
    const hit = avail.find((m) => m && ((m.modelId || m.id) === want));
    if (!hit) {
      const err = tagErr(new Error('WorkBuddy 当前不提供模型「' + want + '」，已中止派发（未发送任务、未扣积分）；请在模型设置里重新选择。'), 'model');
      err.notSent = true;
      throw err;
    }
    try {
      const res = await acp.request('session/set_config_option', { sessionId, configId: 'model', value: want }, 10000);
      const after = readCurrentModel(res);
      if (!after) throw new Error('WorkBuddy 未返回切换后的模型信息');
      if (after !== want) throw new Error('切换后当前模型为 ' + after);
      model = want;
      log('model -> ' + want + ' (session ' + sessionId.slice(0, 8) + ')');
    } catch (e) {
      const err = tagErr(new Error('切换 WorkBuddy 模型到「' + want + '」失败：' + errMsg(e) + '，已中止派发（未发送任务、未扣积分）'), 'model');
      err.notSent = true;
      throw err;
    }
  }
  const d = models.describe('workbuddy', model);
  const free = !!d.free;
  onEvent({
    phase: '模型 ' + (d.name || model) + ' 就绪',
    costNote: free
      ? '使用免费模型 ' + model + '，不扣积分'
      : '当前模型：' + (d.name || model) + '（' + (d.note || 'x') + '，会按 WorkBuddy 规则扣积分）',
    meta: { model },
  });
  return model;
}

async function runOnTask(session, prompt, onEvent, timeoutMs, targetModel) {
  const sessionId = session.sessionId;
  const cwd = session.cwd;
  const acp = await connectAcp(session);
  try {
    onEvent({ phase: '加载 WorkBuddy 任务会话…' });
    let loaded;
    try {
      loaded = await acp.request('session/load', { sessionId, cwd, mcpServers: [] }, 30000);
    } catch (e) {
      throw tagErr(new Error('加载 WorkBuddy 会话失败：' + errMsg(e)), 'connect');
    }
    const model = await pickModel(acp, sessionId, loaded, onEvent, targetModel);
    const res = await promptCore(acp, { sessionId, cwd, prompt, timeoutMs, onEvent, taskSession: session });
    res.meta.model = model;
    return res;
  } finally {
    try { acp.close(); } catch {}
  }
}

/** 后备：通过 host runtime 的 session/new 新建会话（结果不一定显示在窗口里） */
async function runOnHost(host, prompt, onEvent, timeoutMs, targetModel) {
  const acp = await connectAcp(host);
  try {
    onEvent({ phase: '通过 WorkBuddy 后台通道创建会话…' });
    let created;
    try {
      created = await acp.request('session/new', { cwd: WB.workBuddyHome, mcpServers: [] }, 20000);
    } catch (e) {
      throw tagErr(new Error('WorkBuddy 创建后备会话失败：' + errMsg(e)), 'connect');
    }
    const sessionId = created && created.sessionId;
    if (!sessionId) throw tagErr(new Error('WorkBuddy 后备会话未返回 sessionId'), 'connect');
    log('host fallback session: ' + sessionId);
    try {
      await acp.request('session/set_config_option', { sessionId, configId: 'mode', value: 'acceptEdits' }, 10000);
    } catch (e) { log('host fallback set mode failed: ' + errMsg(e)); }
    const model = await pickModel(acp, sessionId, created, onEvent, targetModel);
    const res = await promptCore(acp, { sessionId, cwd: WB.workBuddyHome, prompt, timeoutMs, onEvent, taskSession: null });
    res.meta.model = model;
    return res;
  } finally {
    try { acp.close(); } catch {}
  }
}

async function run({ prompt, onEvent = () => {}, timeoutMs = WB.timeoutMs, model = '' } = {}) {
  onEvent({ phase: '检查 WorkBuddy 状态…' });
  await ui.ensureRunning(onEvent);

  let sessions = ui.freshTaskSessions();
  let sess = sessions[0];
  if (!sess) {
    onEvent({ phase: 'WorkBuddy 尚未打开任务，正在自动新建…' });
    try {
      sess = await ui.seedTaskViaUI(sessions.map((s) => s._file));
    } catch (e) {
      log('seedTaskViaUI failed: ' + errMsg(e));
      sess = null;
    }
    if (sess) await sleep(2500); // 让种子消息的回复先结束
  }

  if (sess) {
    onEvent({ phase: '连接 WorkBuddy 任务会话…' });
    try {
      const res = await runOnTask(sess, prompt, onEvent, timeoutMs, model);
      res.meta.transport = 'ui-task';
      res.meta.taskCwd = sess.cwd;
      return res;
    } catch (e) {
      log('task-session run failed: ' + errMsg(e) + ' (stage=' + e.stage + ')');
      if (e.stage !== 'connect') throw e;
      const host = ui.findHostSession();
      if (!host) throw e;
      onEvent({ phase: '任务会话不可用，改走后台通道…', text: '' });
      const res = await runOnHost(host, prompt, onEvent, timeoutMs, model);
      res.meta.transport = 'host-fallback';
      res.meta.warning = errMsg(e);
      return res;
    }
  }

  const host = ui.findHostSession();
  if (!host) throw new Error('WorkBuddy 已启动，但既无法自动新建任务，也没有可用的后台会话。请先在 WorkBuddy 窗口里手动发一条消息后重试。');
  onEvent({ phase: '通过 WorkBuddy 后台通道执行…' });
  const res = await runOnHost(host, prompt, onEvent, timeoutMs, model);
  res.meta.transport = 'host-fallback';
  return res;
}

module.exports = { run, status: ui.status, ensureRunning: ui.ensureRunning };

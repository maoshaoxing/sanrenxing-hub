'use strict';
/** WorkBuddy 界面侧：会话发现、CDP 状态、启动应用、通过界面创建新任务（种子消息） */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('./config.cjs');
const { listTargets, connect, evaluate, mouseClick } = require('./cdp.cjs');
const { sleep, appendLog, isProcessRunning, pidAlive } = require('./util.cjs');

const WB = config.workbuddy;
const PORT = WB.port;
try { fs.mkdirSync(config.dataDir, { recursive: true }); } catch {}
const LOG_FILE = path.join(config.dataDir, 'server.log');
const log = (...args) => appendLog(LOG_FILE, '[workbuddy]', ...args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

function pickTarget(t) {
  return t.type === 'page' && /index\.html/i.test(t.url || '') && /workbuddy/i.test(t.url || '');
}

function readSessionFile(file) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(WB.sessionsDir, file), 'utf8'));
    j._file = file;
    return j;
  } catch { return null; }
}

/** 是否是 WorkBuddy 界面任务的工作目录：<home>\WorkBuddy\<yyyy-mm-dd-hh-mm-ss> */
function isTaskCwd(cwd) {
  if (!cwd) return false;
  const norm = path.resolve(cwd);
  return path.dirname(norm).toLowerCase() === path.resolve(WB.workspaceRoot).toLowerCase()
    && /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(path.basename(norm));
}

function freshTaskSessions(maxAgeMs = 35000) {
  const now = Date.now();
  const rows = [];
  let files = [];
  try { files = fs.readdirSync(WB.sessionsDir).filter((f) => f.endsWith('.json')); } catch { return rows; }
  for (const f of files) {
    const j = readSessionFile(f);
    if (!j) continue;
    if (j.kind !== 'interactive' || !isTaskCwd(j.cwd)) continue;
    if (now - (j.lastHeartbeat || 0) > maxAgeMs) continue;
    if (!pidAlive(j.pid) || !j.url || !j.sessionId) continue;
    rows.push(j);
  }
  rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return rows;
}

/** WorkBuddy 常驻 host runtime 会话（cwd 为 ~/.workbuddy），作为无法新建任务时的后备 */
function findHostSession() {
  const now = Date.now();
  let files = [];
  try { files = fs.readdirSync(WB.sessionsDir).filter((f) => f.endsWith('.json')); } catch { return null; }
  const rows = [];
  for (const f of files) {
    const j = readSessionFile(f);
    if (!j || j.kind !== 'interactive' || !j.url) continue;
    if (now - (j.lastHeartbeat || 0) > 35000 || !pidAlive(j.pid)) continue;
    if (path.resolve(j.cwd || '').toLowerCase() === path.resolve(WB.workBuddyHome).toLowerCase()) rows.push(j);
  }
  rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return rows[0] || null;
}

async function status() {
  const proc = await isProcessRunning('WorkBuddy.exe');
  let cdp = false;
  let page = false;
  try {
    const list = await listTargets(PORT, 1200);
    cdp = true;
    page = !!list.find(pickTarget);
  } catch {}
  return {
    key: 'workbuddy', name: 'WorkBuddy', process: proc, cdp, page, ready: page,
    port: PORT, taskSessions: page ? freshTaskSessions().length : 0, exeFound: !!WB.exe && fs.existsSync(WB.exe),
  };
}

async function ensureRunning(onEvent) {
  let st = await status();
  if (st.ready) return;
  if (!st.cdp) {
    if (st.process) {
      throw new Error('WorkBuddy 正在运行，但未开启自动化端口（' + PORT + '）。请完全退出 WorkBuddy 后重试，协同台会自动重新启动它。');
    }
    if (!WB.exe || !fs.existsSync(WB.exe)) throw new Error('未找到 WorkBuddy 程序。请先安装并登录 WorkBuddy，或参考 config.example.json 在 config.local.json 中配置 workbuddy.exe。');
    if (onEvent) onEvent({ phase: '正在启动 WorkBuddy（首次约 10 秒）…' });
    // 不放开 --remote-allow-origins：Node 原生 WebSocket 客户端不发送 Origin 头，无需放开任何来源
    const child = spawn(WB.exe, [`--remote-debugging-port=${PORT}`], {
      detached: true, stdio: 'ignore', windowsHide: false,
    });
    child.unref();
    log('launched: ' + WB.exe);
  } else if (onEvent) {
    onEvent({ phase: '等待 WorkBuddy 页面加载…' });
  }
  for (let i = 0; i < 75; i++) {
    await sleep(800);
    st = await status();
    if (st.ready) return;
  }
  throw new Error('WorkBuddy 启动超时：未检测到可用的应用页面（CDP ' + PORT + '）。请手动打开 WorkBuddy 后重试。');
}

async function connectUI(retries = 8) {
  return await connect(PORT, pickTarget, { retries, retryDelayMs: 600 });
}

/**
 * 冷启动（没有新鲜任务会话）时，通过界面发送一条种子消息（“开始工作”）来让 WorkBuddy 创建新任务及其 sidecar 网关。
 * 之后真正的任务指令全部走 ACP，避免 Slate 输入框的不稳定。
 */
async function seedTaskViaUI(existingFiles) {
  const before = new Set(existingFiles || []);
  const t0 = Date.now();
  const c = await connectUI();
  try {
    try { await c.send('Page.bringToFront'); } catch {}
    try { await c.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}

    // 1) 点击侧边栏“新建任务”
    const navRaw = await evaluate(c, `(() => {
      const els = Array.from(document.querySelectorAll('button, [role=button]')).filter((b) => {
        const t = (b.innerText || '').replace(/\\s+/g, ' ').trim();
        const r = b.getBoundingClientRect();
        return t === '新建任务' && r.width > 2 && r.height > 2;
      });
      const b = els[0];
      if (!b) return '';
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);
    })()`);
    if (navRaw) {
      const [nx, ny] = JSON.parse(navRaw);
      await mouseClick(c, nx, ny);
      log('seed: clicked 新建任务');
    } else {
      log('seed: 新建任务 button not found (maybe already on welcome page)');
    }
    await sleep(900);

    // 2) 聚焦 Slate 编辑器并插入种子文本
    const edRaw = await evaluate(c, `(() => {
      const e = document.querySelector('[data-slate-editor=true]');
      if (!e) return '';
      const r = e.getBoundingClientRect();
      if (r.width < 20 || r.height < 10) return '';
      return JSON.stringify([r.x + Math.min(r.width / 2, 260), r.y + Math.min(24, r.height / 2)]);
    })()`);
    if (!edRaw) throw new Error('未找到 WorkBuddy 输入框');
    const [ex, ey] = JSON.parse(edRaw);
    await mouseClick(c, ex, ey);
    await sleep(220);
    await c.send('Input.insertText', { text: '开始工作' });
    await sleep(450);

    // 3) 发送按钮：编辑器右下角的圆角按钮（按几何位置定位）
    const sendRaw = await evaluate(c, `(() => {
      const e = document.querySelector('[data-slate-editor=true]');
      if (!e) return '';
      const r = e.getBoundingClientRect();
      const cands = Array.from(document.querySelectorAll('[role=button], button')).map((b) => ({ b, r: b.getBoundingClientRect() })).filter((x) => x.r.width > 0 && x.r.height > 0 && x.r.width <= 56 && x.r.top >= r.bottom - 6 && x.r.left >= r.right - 70 && x.r.left <= r.right + 20);
      cands.sort((a, b) => b.r.left - a.r.left);
      const c = cands[0];
      if (!c) return '';
      return JSON.stringify({ x: c.r.x + c.r.width / 2, y: c.r.y + c.r.height / 2, cls: String(c.b.className).slice(0, 70) });
    })()`);
    if (!sendRaw) throw new Error('未找到 WorkBuddy 发送按钮');
    const snd = JSON.parse(sendRaw);
    log('seed: click send ' + JSON.stringify(snd));
    await mouseClick(c, snd.x, snd.y);

    // 4) 等待新任务 sidecar 会话文件出现
    for (let i = 0; i < 50; i++) {
      await sleep(500);
      const fresh = freshTaskSessions(60000).find((j) => !before.has(j._file) || (j.startedAt || 0) >= t0 - 1500);
      if (fresh) {
        log('seed: new task session ' + fresh._file + ' sid=' + fresh.sessionId + ' cwd=' + fresh.cwd + ' url=' + fresh.url);
        return fresh;
      }
    }
    throw new Error('发送种子指令后未检测到新的 WorkBuddy 任务会话');
  } finally {
    try { c.close(); } catch {}
  }
}

/** 扫描任务工作目录里本次新生成/修改的文件（交付物） */
function scanWorkspaceFiles(dir, sinceMs, maxFiles = 20) {
  const out = [];
  const skip = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build']);
  (function walk(d, depth) {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < 2 && !skip.has(e.name)) walk(full, depth + 1);
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(full);
          if (st.isFile() && st.size > 0 && st.mtimeMs >= sinceMs) out.push({ path: full, name: e.name, size: st.size, mtimeMs: st.mtimeMs });
        } catch {}
      }
    }
  })(dir, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, maxFiles);
}

module.exports = {
  PORT, log, pickTarget, isTaskCwd, freshTaskSessions, findHostSession, status, ensureRunning, connectUI, seedTaskViaUI, scanWorkspaceFiles,
};

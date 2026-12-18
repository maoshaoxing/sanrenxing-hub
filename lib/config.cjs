'use strict';
/**
 * 三人行协同台 —— 路径、模型与端口配置
 *
 * 覆盖优先级：环境变量 > config.local.json（或 %APPDATA%\sanrenxing-hub\config.json）> 自动探测
 * 应用安装位置会自动在常见目录与 Windows 卸载注册表中查找；找不到时可在 config.local.json 中显式指定。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const APP_ID = 'sanrenxing-hub';
const APP_NAME = '三人行协同台';
const hubDir = path.resolve(__dirname, '..');
const HOME = os.homedir();
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const PROGRAMFILES = process.env.ProgramFiles || 'C:\\Program Files';
const PROGRAMFILES_X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const APP_STATE_DIR = path.join(LOCALAPPDATA, APP_ID);

// 版本号唯一来源：package.json（读不到时用占位符，避免与发行版本不一致的硬编码）
let VERSION = '0.0.0';
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(hubDir, 'package.json'), 'utf8'));
  if (pkg && pkg.version) VERSION = String(pkg.version);
} catch {}

// 各成员模型的出厂默认值（用户在界面/配置文件里的覆盖优先）
const MODEL_DEFAULTS = {
  opencode: 'opencode/deepseek-v4.1-flash-free',
  // 豆包工作是网页端应用，没有可编程的模型切换接口；follow-app 表示“沿用窗口内手动选择的模型”
  doubao: 'follow-app',
  workbuddy: 'hy4flash-free',
};
const MODEL_ID_RE = /^[A-Za-z0-9][\w./:@+-]{0,119}$/;

// ---------------------------------------------------------------------------
// 可选本地配置
// ---------------------------------------------------------------------------
const CONFIG_FILES = [
  path.join(hubDir, 'config.local.json'),
  path.join(APPDATA, APP_ID, 'config.json'),
];

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function loadOverrides() {
  const merged = {};
  for (const f of CONFIG_FILES) {
    const j = readJson(f);
    if (!j || typeof j !== 'object') continue;
    for (const [k, v] of Object.entries(j)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && merged[k] && typeof merged[k] === 'object' && !Array.isArray(merged[k])) {
        merged[k] = { ...merged[k], ...v };
      } else {
        merged[k] = v;
      }
    }
  }
  return merged;
}

const ov = loadOverrides();
const env = process.env;

function pickStr(...vals) {
  for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
}
function pickPort(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  }
  return 0;
}
function pickInt(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return 0;
}
function section(name) {
  return ov && ov[name] && typeof ov[name] === 'object' && !Array.isArray(ov[name]) ? ov[name] : {};
}

// ---------------------------------------------------------------------------
// 通用路径探测
// ---------------------------------------------------------------------------
function isFile(p) {
  if (!p) return false;
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function firstExisting(...cands) {
  for (const p of cands) if (p && isFile(p)) return p;
  return '';
}

function which(cmd) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
  for (const d of dirs) {
    const direct = path.join(d, cmd);
    if (isFile(direct)) return direct;
    for (const ext of exts) {
      const full = path.join(d, cmd.toLowerCase().endsWith(ext.toLowerCase()) ? cmd : cmd + ext);
      if (isFile(full)) return full;
    }
  }
  return '';
}

function decodeRegBuffer(buf) {
  if (!buf || !buf.length) return '';
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {}
  try { return new TextDecoder('gbk').decode(buf); } catch {}
  return buf.toString('latin1');
}

const UNINSTALL_KEYS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

/** 从 Windows 卸载注册表读取匹配的安装信息（只读，不修改任何键） */
function regUninstallEntries(term) {
  const entries = [];
  for (const key of UNINSTALL_KEYS) {
    let r;
    try {
      r = spawnSync('reg.exe', ['query', key, '/s', '/f', term, '/d'], { windowsHide: true, timeout: 4000 });
    } catch { continue; }
    if (!r || !r.stdout || !r.stdout.length) continue;
    const text = decodeRegBuffer(r.stdout);
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/^HKEY_/i.test(line)) { cur = null; continue; }
      const m = line.match(/^(DisplayName|DisplayIcon|InstallLocation|UninstallString|QuietUninstallString)\s+REG_\w+\s+(.*)$/i);
      if (!m) continue;
      if (!cur) { cur = {}; entries.push(cur); }
      cur[m[1].toLowerCase()] = m[2].trim();
    }
  }
  return entries;
}

function cleanRegPath(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/,\s*-?\d+\s*$/, '').trim();
  if (s.startsWith('"')) {
    const m = s.match(/^"([^"]+)"/);
    if (m) return m[1].trim();
  }
  const m = s.match(/^(.*?\.(?:exe|ico|dll))\b/i);
  return m ? m[1].trim() : s;
}

function appCandidatesFromRegistry(exeName, entries) {
  const exeLower = exeName.toLowerCase();
  const subs = ['', 'app', 'Application', path.join('Application', 'DoubaoWork'), path.join('Application', 'app')];
  const tryDir = (dir) => {
    if (!dir) return '';
    const bases = [dir, path.dirname(dir)];
    for (const base of bases) {
      for (const sub of subs) {
        const cand = path.join(base, sub, exeName);
        if (isFile(cand)) return cand;
      }
    }
    return '';
  };
  for (const e of entries) {
    for (const field of ['displayicon', 'uninstallstring', 'quietuninstallstring', 'installlocation']) {
      const raw = e[field];
      if (!raw) continue;
      const p = cleanRegPath(raw);
      if (!p) continue;
      if (p.toLowerCase().endsWith('\\' + exeLower) && isFile(p)) return p;
      const dir = /\.(exe|ico|dll)$/i.test(p) ? path.dirname(p) : p;
      const hit = tryDir(dir);
      if (hit) return hit;
    }
  }
  return '';
}

// ---------------------------------------------------------------------------
// 各应用路径探测（结果缓存）
// ---------------------------------------------------------------------------
const cache = {};

function findOpenCodeCli() {
  if (cache.opencodeExe !== undefined) return cache.opencodeExe;
  const base = path.join(APPDATA, 'ai.opencode.desktop', 'cli');
  try {
    const found = fs.readdirSync(base)
      .map((d) => {
        const full = path.join(base, d, 'opencode-cli.exe');
        try { return isFile(full) ? { full, m: fs.statSync(full).mtimeMs } : null; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.m - a.m);
    if (found.length) { cache.opencodeExe = found[0].full; return cache.opencodeExe; }
  } catch {}
  cache.opencodeExe = which('opencode-cli.exe');
  return cache.opencodeExe;
}

function findDoubaoExe() {
  if (cache.doubaoExe !== undefined) return cache.doubaoExe;
  const standard = [
    path.join(LOCALAPPDATA, 'DoubaoWork', 'Application', 'DoubaoWork', 'app', 'DoubaoWork.exe'),
    path.join(LOCALAPPDATA, 'DoubaoWork', 'Application', 'DoubaoWork', 'DoubaoWork.exe'),
    path.join(LOCALAPPDATA, 'Programs', 'DoubaoWork', 'DoubaoWork.exe'),
    path.join(PROGRAMFILES, 'DoubaoWork', 'DoubaoWork.exe'),
    path.join(PROGRAMFILES_X86, 'DoubaoWork', 'DoubaoWork.exe'),
  ];
  let found = firstExisting(...standard);
  if (!found) {
    try { found = appCandidatesFromRegistry('DoubaoWork.exe', regUninstallEntries('DoubaoWork')); } catch {}
  }
  if (!found) found = which('DoubaoWork.exe');
  cache.doubaoExe = found || '';
  return cache.doubaoExe;
}

function findWorkBuddyExe() {
  if (cache.workbuddyExe !== undefined) return cache.workbuddyExe;
  const standard = [
    path.join(LOCALAPPDATA, 'Programs', 'WorkBuddy', 'WorkBuddy.exe'),
    path.join(LOCALAPPDATA, 'WorkBuddy', 'WorkBuddy.exe'),
    path.join(LOCALAPPDATA, 'WorkBuddy', 'Application', 'WorkBuddy.exe'),
    path.join(PROGRAMFILES, 'WorkBuddy', 'WorkBuddy.exe'),
    path.join(PROGRAMFILES_X86, 'WorkBuddy', 'WorkBuddy.exe'),
  ];
  let found = firstExisting(...standard);
  if (!found) {
    try { found = appCandidatesFromRegistry('WorkBuddy.exe', regUninstallEntries('WorkBuddy')); } catch {}
  }
  if (!found) found = which('WorkBuddy.exe');
  cache.workbuddyExe = found || '';
  return cache.workbuddyExe;
}

function findEdge() {
  const cands = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    path.join(LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  return firstExisting(...cands);
}

const ovOpenCode = section('opencode');
const ovDoubao = section('doubao');
const ovWorkBuddy = section('workbuddy');

const dataDirRaw = pickStr(env.HUB_DATA_DIR, ov.dataDir, path.join(APP_STATE_DIR, 'data'));
const dataDir = path.resolve(hubDir, dataDirRaw);

const opencode = {
  model: pickStr(env.OPENCODE_MODEL, ovOpenCode.model, MODEL_DEFAULTS.opencode),
  timeoutMs: pickInt(env.OPENCODE_TIMEOUT_MS, ovOpenCode.timeoutMs, 180000),
  workDir: path.resolve(hubDir, pickStr(env.OPENCODE_WORKDIR, ovOpenCode.workDir, path.join(APP_STATE_DIR, 'opencode-workspace'))),
  get exe() {
    return pickStr(env.OPENCODE_CLI, ovOpenCode.exe, findOpenCodeCli());
  },
};

const doubao = {
  port: pickPort(env.DOUBAO_PORT, ovDoubao.port, 9333),
  timeoutMs: pickInt(env.DOUBAO_TIMEOUT_MS, ovDoubao.timeoutMs, 180000),
  workDir: path.resolve(hubDir, pickStr(env.DOUBAO_WORKDIR, ovDoubao.workDir, path.join(APP_STATE_DIR, 'doubao-workspace'))),
  // 仅在配置文件中记录，用于说明“跟随窗口内手动选择的模型”；协同台不会也无法程序化切换
  model: pickStr(env.DOUBAO_MODEL, ovDoubao.model, MODEL_DEFAULTS.doubao),
  get exe() {
    return pickStr(env.DOUBAO_EXE, ovDoubao.exe, findDoubaoExe());
  },
};

const workbuddy = {
  port: pickPort(env.WORKBUDDY_PORT, ovWorkBuddy.port, 9331),
  sessionsDir: path.join(HOME, '.workbuddy', 'sessions'),
  workspaceRoot: path.resolve(pickStr(env.WORKBUDDY_WORKSPACE_ROOT, path.join(HOME, 'WorkBuddy'))),
  workBuddyHome: path.resolve(pickStr(env.WORKBUDDY_HOME, path.join(HOME, '.workbuddy'))),
  timeoutMs: pickInt(env.WORKBUDDY_TIMEOUT_MS, ovWorkBuddy.timeoutMs, 420000),
  // 默认用实测可用且名字带 free 的模型，避免消耗 WorkBuddy 积分
  model: pickStr(env.WORKBUDDY_MODEL, ovWorkBuddy.model, MODEL_DEFAULTS.workbuddy),
  // 权限确认默认只允许“本次允许”，allow_always 需显式开启
  allowAlwaysPermissions: ovWorkBuddy.allowAlwaysPermissions === true,
  get exe() {
    return pickStr(env.WORKBUDDY_EXE, ovWorkBuddy.exe, findWorkBuddyExe());
  },
};

// ---------------------------------------------------------------------------
// 模型配置：运行时生效 + 写入配置文件（环境变量优先，锁定时只读）
// ---------------------------------------------------------------------------
const MODEL_ENV_LOCK = {
  opencode: !!pickStr(env.OPENCODE_MODEL),
  doubao: !!pickStr(env.DOUBAO_MODEL),
  workbuddy: !!pickStr(env.WORKBUDDY_MODEL),
};

function writeTargetFile() {
  if (env.HUB_CONFIG_FILE) return path.resolve(env.HUB_CONFIG_FILE);
  for (const f of CONFIG_FILES) {
    try { if (fs.existsSync(f)) return f; } catch {}
  }
  return path.join(hubDir, 'config.local.json');
}

function applyModel(agentId, value) {
  if (MODEL_ENV_LOCK[agentId]) return false; // 环境变量优先级最高，本次运行不覆盖
  if (agentId === 'opencode') opencode.model = value;
  else if (agentId === 'workbuddy') workbuddy.model = value;
  else if (agentId === 'doubao') doubao.model = value;
  else return false;
  return true;
}

function validateModel(agentId, raw) {
  const value = String(raw == null ? '' : raw).trim();
  if (!(agentId in MODEL_DEFAULTS)) throw new Error('未知成员：' + agentId);
  if (agentId === 'doubao') {
    if (value !== MODEL_DEFAULTS.doubao) {
      throw new Error('豆包工作的模型只能在豆包工作窗口内手动切换，协同台无法程序化修改。');
    }
    return value;
  }
  if (!MODEL_ID_RE.test(value)) throw new Error('模型 ID 格式不合法：' + value);
  return value;
}

/** 保存模型到配置文件并立即在本次运行中生效；返回 { file, applied } */
function saveModels(patch) {
  const file = writeTargetFile();
  const cur = (() => { const j = readJson(file); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; })();
  const applied = {};
  for (const [id, raw] of Object.entries(patch || {})) {
    if (!(id in MODEL_DEFAULTS)) continue;
    const value = validateModel(id, raw);
    if (!cur[id] || typeof cur[id] !== 'object' || Array.isArray(cur[id])) cur[id] = {};
    cur[id].model = value;
    if (applyModel(id, value)) applied[id] = value;
    else applied[id] = null;
  }
  if (!Object.keys(applied).length) throw new Error('没有可保存的模型配置');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n', 'utf8');
  return { file, applied };
}

/** 清除配置文件中的模型项并回到默认值 */
function resetModels() {
  const file = writeTargetFile();
  const cur = (() => { const j = readJson(file); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; })();
  const removed = [];
  for (const id of Object.keys(MODEL_DEFAULTS)) {
    const sec = cur[id];
    if (sec && typeof sec === 'object' && !Array.isArray(sec) && 'model' in sec) {
      delete sec.model;
      removed.push(id);
      if (!Object.keys(sec).length) delete cur[id];
    }
  }
  if (Object.keys(cur).length) fs.writeFileSync(file, JSON.stringify(cur, null, 2) + '\n', 'utf8');
  else { try { fs.rmSync(file, { force: true }); } catch {} }
  for (const id of Object.keys(MODEL_DEFAULTS)) {
    if (MODEL_ENV_LOCK[id]) continue;
    applyModel(id, MODEL_DEFAULTS[id]);
  }
  return { file, removed };
}

module.exports = {
  APP_ID,
  APP_NAME,
  VERSION,
  hubDir,
  home: HOME,
  appStateDir: APP_STATE_DIR,
  dataDir,
  configFiles: CONFIG_FILES,
  MODEL_DEFAULTS,
  MODEL_ENV_LOCK,
  modelsFile: writeTargetFile(),
  saveModels,
  resetModels,
  server: {
    basePort: pickPort(env.HUB_PORT, ov.port, 8765),
    maxPortTries: 12,
  },
  opencode,
  doubao,
  workbuddy,
  edge: pickStr(env.EDGE_EXE, typeof ov.edge === 'string' ? ov.edge : '', findEdge()),
  edgeProfileDir: path.join(APP_STATE_DIR, 'edge-app'),
};

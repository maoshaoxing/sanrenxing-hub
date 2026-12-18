'use strict';
/** 启动器：如本地服务未运行则后台启动，然后用 Edge 应用模式打开“三人行协同台”独立窗口 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const config = require('./lib/config.cjs');
const { fetchJson, sleep } = require('./lib/util.cjs');

const dataDir = config.dataDir;
fs.mkdirSync(dataDir, { recursive: true });
const runtimeFile = path.join(dataDir, 'runtime.json');
const logFile = path.join(dataDir, 'launcher.log');
const log = (msg) => { try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`); } catch {} };

async function ping(port) {
  try {
    const r = await fetchJson(`http://127.0.0.1:${port}/api/ping`, 900);
    return r && r.app === config.APP_ID ? r : null;
  } catch { return null; }
}

async function findRunning() {
  try {
    const rt = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
    if (rt && rt.port && await ping(rt.port)) return rt.port;
  } catch {}
  for (let i = 0; i < config.server.maxPortTries; i++) {
    const port = config.server.basePort + i;
    if (await ping(port)) return port;
  }
  return null;
}

async function ensureServer() {
  let port = await findRunning();
  if (port) return port;
  const out = fs.openSync(path.join(dataDir, 'server.out.log'), 'a');
  const child = spawn(process.execPath, [path.join(config.hubDir, 'server.cjs')], {
    cwd: config.hubDir, detached: true, stdio: ['ignore', out, out], windowsHide: true,
  });
  child.unref();
  log('spawned server pid=' + child.pid);
  for (let i = 0; i < 60; i++) {
    await sleep(200);
    try {
      const rt = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
      if (rt && rt.port && rt.pid === child.pid && await ping(rt.port)) return rt.port;
    } catch {}
  }
  // 可能另一个实例刚好先启动
  return await findRunning();
}

function findBrowser() {
  const cands = [
    config.edge,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const p of cands) { try { if (p && fs.existsSync(p)) return p; } catch {} }
  return '';
}

/** 已有可见的「三人行协同台」窗口时直接聚焦，避免重复双击快捷方式开出多个窗口 */
function focusExistingWindow() {
  if (process.platform !== 'win32') return false;
  try {
    const script = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$p = Get-Process -Name msedge,chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq '三人行协同台' } | Select-Object -First 1
if ($p) {
  $ws = New-Object -ComObject WScript.Shell
  [void]$ws.AppActivate($p.Id)
  Write-Output 'FOUND'
}
`;
    const r = spawnSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { windowsHide: true, timeout: 8000 });
    return /FOUND/.test((r.stdout || Buffer.alloc(0)).toString('utf8'));
  } catch { return false; }
}

async function openWindow(port) {
  const url = `http://127.0.0.1:${port}/`;
  if (focusExistingWindow()) {
    log('focused existing app window -> ' + url);
    return;
  }
  const browser = findBrowser();
  if (!browser) {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    log('no edge/chrome found, opened default browser');
    return;
  }
  try { fs.mkdirSync(config.edgeProfileDir, { recursive: true }); } catch {}
  const args = [
    `--app=${url}`,
    `--user-data-dir=${config.edgeProfileDir}`,
    '--window-size=1460,980',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
    '--disable-features=msEdgeTranslate,Translate',
    '--lang=zh-CN',
  ];
  const child = spawn(browser, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  log('opened app window: ' + browser + ' -> ' + url);
}

(async () => {
  const port = await ensureServer();
  if (!port) { log('ERROR: server failed to start'); process.exit(1); }
  await openWindow(port);
  process.exit(0);
})().catch((e) => { log('launcher error: ' + (e && e.stack || e)); process.exit(1); });

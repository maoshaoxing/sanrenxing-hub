'use strict';
/**
 * 停止后台服务：先读取 runtime.json，再用 /api/ping 核对 pid 与启动时间，
 * 只有确认是我们自己启动的那个实例才结束进程，避免 PID 复用误杀其他程序。
 */
const fs = require('fs');
const path = require('path');
const config = require('./lib/config.cjs');

const rtFile = path.join(config.dataDir, 'runtime.json');

function readRuntime() {
  try { return JSON.parse(fs.readFileSync(rtFile, 'utf8')); } catch { return null; }
}

async function ping(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    const j = await res.json();
    return j && j.app === config.APP_ID ? j : null;
  } catch { return null; }
}

function kill(pid) {
  try {
    process.kill(pid);
    return true;
  } catch (e) {
    // Windows 上 Node 的 process.kill 使用 TerminateProcess；进程已消失会抛错
    return !!(e && e.code === 'EPERM');
  }
}

async function main() {
  const rt = readRuntime();
  if (!rt || !rt.pid) {
    console.log('未找到正在运行的协同台后台服务');
    return;
  }
  const info = await ping(rt.port);
  if (!info) {
    console.log('后台服务已不在运行（端口 ' + rt.port + ' 无响应），仅清理运行记录');
    try { fs.unlinkSync(rtFile); } catch {}
    return;
  }
  if (info.pid !== rt.pid || (rt.startedAt && info.startedAt !== rt.startedAt)) {
    console.log('运行记录与当前服务不匹配（记录 PID ' + rt.pid + '，实际 PID ' + info.pid + '），已跳过结束进程，仅清理运行记录');
    try { fs.unlinkSync(rtFile); } catch {}
    return;
  }
  if (kill(rt.pid)) console.log('已停止协同台后台服务（PID ' + rt.pid + '）');
  else console.log('无法停止后台服务（PID ' + rt.pid + '），可能已退出或无权限');
  try { fs.unlinkSync(rtFile); } catch {}
}

main().catch((e) => {
  console.error('停止失败：' + (e && e.message || e));
  process.exit(1);
});

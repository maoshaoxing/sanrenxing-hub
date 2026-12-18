'use strict';
const fs = require('fs');
const { execFile } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 去掉空白与零宽字符，用于比较页面文本是否包含输入内容 */
function normText(s) {
  return String(s == null ? '' : s).replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
}

function errMsg(e) {
  if (!e) return '未知错误';
  return e.message ? e.message : String(e);
}

function appendLog(file, ...args) {
  try {
    const parts = args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    });
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${parts.join(' ')}\n`);
    try {
      if (fs.statSync(file).size > 3 * 1024 * 1024) {
        const buf = fs.readFileSync(file);
        fs.writeFileSync(file, buf.subarray(buf.length - 1024 * 1024));
      }
    } catch {}
  } catch {}
}

function execFileP(file, args, opts = {}) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { timeout: opts.timeout || 6000, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
        resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    } catch (e) {
      resolve({ err: e, stdout: '', stderr: '' });
    }
  });
}

async function isProcessRunning(imageName) {
  try {
    const { stdout } = await execFileP('tasklist.exe', ['/FI', `IMAGENAME eq ${imageName}`, '/NH', '/FO', 'CSV']);
    return stdout.toLowerCase().includes(`"${imageName.toLowerCase()}"`);
  } catch {
    return false;
  }
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (e) {
    return !!(e && e.code === 'EPERM');
  }
}

async function fetchJson(url, timeoutMs = 2500, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

module.exports = { sleep, normText, errMsg, appendLog, execFileP, isProcessRunning, pidAlive, fetchJson };

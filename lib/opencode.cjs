'use strict';
/** OpenCode 适配器：调用本机 OpenCode CLI（免费模型），解析 NDJSON 事件流 */
const fs = require('fs');
const { spawn } = require('child_process');
const config = require('./config.cjs');
const { errMsg, execFileP } = require('./util.cjs');

function available() {
  try { return fs.existsSync(config.opencode.exe); } catch { return false; }
}

/** 只读列出本机 OpenCode CLI 可用模型 ID（用于刷新免费模型目录，不触发推理） */
async function listModelIds(timeoutMs = 8000) {
  const exe = config.opencode.exe;
  if (!exe || !available()) return { ok: false, ids: [], error: '未找到 OpenCode CLI' };
  const r = await execFileP(exe, ['models'], { timeout: timeoutMs });
  if (r.err) {
    const msg = r.err.code === 'ETIMEDOUT' || /timed? ?out/i.test(errMsg(r.err)) ? '读取 OpenCode 模型列表超时' : errMsg(r.err);
    return { ok: false, ids: [], error: msg };
  }
  const ids = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9][\w.~-]*\/[\w.:~/-]+$/.test(s));
  return { ok: ids.length > 0, ids, error: ids.length ? null : 'OpenCode CLI 未返回模型列表' };
}

function runOpenCode(prompt, { onEvent = () => {}, timeoutMs = config.opencode.timeoutMs, cwd = config.opencode.workDir, model = config.opencode.model } = {}) {
  const useModel = String(model || '').trim() || config.opencode.model;
  return new Promise((resolve, reject) => {
    if (!available()) {
      reject(new Error('未找到 OpenCode CLI：' + config.opencode.exe));
      return;
    }
    const args = ['run', '--format', 'json', '-m', useModel, prompt];
    let child;
    try {
      try { fs.mkdirSync(cwd, { recursive: true }); } catch {}
      child = spawn(config.opencode.exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new Error('启动 OpenCode 失败：' + errMsg(e)));
      return;
    }
    let text = '';
    let stderr = '';
    let buf = '';
    let cost = 0;
    let tokens = null;
    const stepErrors = [];
    let finished = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
    }, timeoutMs);

    const finish = (fn, val) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      fn(val);
    };

    const handleLine = (line) => {
      const s = line.trim();
      if (!s) return;
      let evt;
      try { evt = JSON.parse(s); } catch { return; }
      if (evt.type === 'text' && evt.part && typeof evt.part.text === 'string') {
        text += evt.part.text;
        onEvent({ phase: '生成中', text: text.trim() });
      } else if (evt.type === 'step_finish' && evt.part) {
        if (typeof evt.part.cost === 'number') cost += evt.part.cost;
        if (evt.part.tokens) tokens = evt.part.tokens;
      } else if (evt.type === 'error') {
        const msg = (evt.error && (evt.error.data && evt.error.data.message || evt.error.message)) || evt.message || '未知错误';
        stepErrors.push(String(msg).slice(0, 300));
      } else if ((evt.type === 'tool' || evt.type === 'tool_use') && evt.part) {
        onEvent({ phase: '调用工具：' + (evt.part.tool || evt.part.name || 'tool') });
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', (e) => finish(reject, new Error('启动 OpenCode 失败：' + errMsg(e))));
    child.on('close', (code) => {
      if (buf.trim()) handleLine(buf);
      if (timedOut) {
        const err = new Error('OpenCode 运行超时');
        err.partialText = text.trim();
        finish(reject, err);
        return;
      }
      const out = text.trim();
      if (out && (code === 0 || stepErrors.length === 0)) {
        finish(resolve, { text: out, meta: { cost, tokens, model: useModel, exitCode: code } });
      } else {
        finish(reject, new Error('OpenCode 未返回结果（退出码 ' + code + '）：' + (stepErrors[0] || stderr.trim().slice(-300) || '无输出')));
      }
    });
  });
}

module.exports = { available, listModelIds, runOpenCode };

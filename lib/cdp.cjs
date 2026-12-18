'use strict';
/** 极简 CDP 客户端（Node 24 原生 WebSocket / fetch，无第三方依赖） */
const { sleep } = require('./util.cjs');

async function listTargets(port, timeoutMs = 2500) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('CDP HTTP ' + res.status);
  return await res.json();
}

async function connect(port, match, { retries = 1, retryDelayMs = 500 } = {}) {
  const pred = typeof match === 'function'
    ? match
    : (typeof match === 'string'
      ? (t) => (t.url || '').includes(match) || (t.title || '').includes(match)
      : (t) => match.test((t.url || '') + ' ' + (t.title || '')));
  let lastErr = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const list = await listTargets(port);
      const pages = list.filter((t) => t.type === 'page');
      const target = pages.find(pred);
      if (!target) throw new Error('未找到匹配页面，当前页面：' + pages.map((p) => p.url).join(' , '));
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        const to = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), 5000);
        ws.onopen = () => { clearTimeout(to); resolve(); };
        ws.onerror = () => { clearTimeout(to); reject(new Error('CDP WebSocket 连接失败')); };
      });
      let nextId = 1;
      let closed = false;
      const pending = new Map();
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error('CDP ' + (msg.error.message || JSON.stringify(msg.error))));
          else p.resolve(msg.result);
        }
      };
      ws.onclose = () => {
        closed = true;
        for (const [, p] of pending) p.reject(new Error('CDP 连接已断开'));
        pending.clear();
      };
      ws.onerror = () => {};
      const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
        if (closed) { reject(new Error('CDP 连接已断开')); return; }
        const id = nextId++;
        const timer = setTimeout(() => {
          if (pending.has(id)) { pending.delete(id); reject(new Error('CDP 调用超时: ' + method)); }
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        });
        try { ws.send(JSON.stringify({ id, method, params })); }
        catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
      });
      const close = () => { try { ws.close(); } catch {} };
      return { send, close, target, get closed() { return closed; } };
    } catch (e) {
      lastErr = e;
      if (attempt < retries - 1) await sleep(retryDelayMs);
    }
  }
  throw lastErr || new Error('CDP 连接失败');
}

async function evaluate(conn, expression) {
  const r = await conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) {
    const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
    throw new Error('页面脚本异常: ' + String(d || r.exceptionDetails.text || '').slice(0, 300));
  }
  return r && r.result ? r.result.value : undefined;
}

async function mouseClick(conn, x, y) {
  await conn.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

module.exports = { listTargets, connect, evaluate, mouseClick };

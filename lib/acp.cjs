'use strict';
/**
 * WorkBuddy ACP 客户端（基于实测可用的本地网关协议）
 *  - POST /api/v1/acp/connect  -> connectionId (+ sessionToken)
 *  - POST /api/v1/acp          -> JSON-RPC 请求；响应本身是 SSE 流，既承载 session/update 也承载最终结果
 *  - GET  /api/v1/acp (SSE)    -> 仅用于接收服务端主动请求（权限确认等）；忽略其中的 session/update，避免重复
 */
const { sleep } = require('./util.cjs');

function makeAcp(port, { onLog = () => {}, allowAlways = false } = {}) {
  const base = `http://127.0.0.1:${port}/api/v1/acp`;
  let connId = '';
  let token = '';
  let nextId = 1;
  let closed = false;
  let sseAbort = null;
  const pending = new Map();
  const updateHandlers = new Set();

  const headers = () => {
    const h = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'X-CodeBuddy-Request': '1',
      'acp-connection-id': connId,
    };
    if (token) h['acp-session-token'] = token;
    return h;
  };

  async function replyToServerRequest(msg) {
    const method = msg.method || '';
    let result = { outcome: { outcome: 'cancelled' } };
    if (/permission/i.test(method)) {
      const options = Array.isArray(msg.params && msg.params.options) ? msg.params.options : [];
      // 默认只做「本次允许」，不授予长期权限；allow_always 需在配置中显式开启
      const allow = options.find((o) => o && o.kind === 'allow_once')
        || (allowAlways ? options.find((o) => o && o.kind === 'allow_always') : null)
        || options.find((o) => o && typeof o.kind === 'string' && o.kind.startsWith('allow') && o.kind !== 'allow_always');
      if (allow) result = { outcome: { outcome: 'selected', optionId: allow.optionId } };
    }
    onLog('ACP server request: ' + method + ' -> ' + JSON.stringify(result).slice(0, 180));
    try {
      const res = await fetch(base, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) });
      if (res.ok && (res.headers.get('content-type') || '').includes('text/event-stream')) {
        pumpSse(res, true).catch(() => {});
      } else {
        try { await res.text(); } catch {}
      }
    } catch (e) {
      onLog('ACP reply error: ' + e.message);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    // JSON-RPC 响应
    if (msg.id !== undefined && msg.id !== null && msg.method === undefined) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error).slice(0, 300)));
        else p.resolve(msg.result);
      }
      return;
    }
    // 会话更新通知
    if (msg.method === 'session/update') {
      for (const h of updateHandlers) {
        try { h(msg.params || {}); } catch (e) { onLog('ACP update handler error: ' + e.message); }
      }
      return;
    }
    // 服务端 -> 客户端请求（权限确认等）
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      await replyToServerRequest(msg);
    }
  }

  async function pumpSse(res, ignoreUpdates) {
    if (!res || !res.body) return;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          let msg;
          try { msg = JSON.parse(data); } catch { continue; }
          const items = Array.isArray(msg) ? msg : [msg];
          for (const item of items) {
            if (ignoreUpdates && item && item.method === 'session/update') continue;
            await handleMessage(item);
          }
        }
      }
    } catch (e) {
      if (!closed) onLog('ACP stream error: ' + e.message);
    }
  }

  function rejectPending(reason) {
    for (const [, p] of pending) p.reject(new Error(reason));
    pending.clear();
  }

  async function connect() {
    const res = await fetch(base + '/connect', {
      method: 'POST',
      headers: { 'X-CodeBuddy-Request': '1', 'Accept': 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error('ACP connect HTTP ' + res.status + ': ' + (await res.text()).slice(0, 200));
    const raw = await res.json();
    const p = raw.data || raw;
    connId = p.connectionId || '';
    token = p.sessionToken || '';
    if (!connId) throw new Error('ACP connect 未返回 connectionId');
    // 备用 GET SSE：只处理服务端主动请求（权限确认等）
    sseAbort = new AbortController();
    fetch(base, {
      headers: {
        'Accept': 'text/event-stream',
        'X-CodeBuddy-Request': '1',
        'acp-connection-id': connId,
        ...(token ? { 'acp-session-token': token } : {}),
      },
      signal: sseAbort.signal,
    }).then(async (r) => {
      if (!r.ok || !(r.headers.get('content-type') || '').includes('text/event-stream')) return;
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, '\n');
          let idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const data = block.split('\n').filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).replace(/^ /, '')).join('\n');
            if (!data) continue;
            let msg;
            try { msg = JSON.parse(data); } catch { continue; }
            const items = Array.isArray(msg) ? msg : [msg];
            for (const item of items) {
              if (item && item.method === 'session/update') continue;
              await handleMessage(item);
            }
          }
        }
      } catch {}
    }).catch(() => {});
    await sleep(120);
  }

  async function notify(method, params) {
    if (closed) return;
    try {
      const res = await fetch(base, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', method, params }) });
      if (res.ok) pumpSse(res, false).catch(() => {}); else res.text().catch(() => {});
    } catch {}
  }

  async function request(method, params, timeoutMs = 30000) {
    if (closed) throw new Error('ACP 连接已关闭');
    const id = nextId++;
    const pr = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('ACP 请求超时: ' + method));
      }, timeoutMs);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
    let res;
    try {
      res = await fetch(base, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    } catch (e) {
      const p = pending.get(id);
      if (p) { pending.delete(id); p.reject(new Error('ACP 请求发送失败: ' + e.message)); }
      return await pr;
    }
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      const p = pending.get(id);
      if (p) { pending.delete(id); p.reject(new Error('ACP HTTP ' + res.status + ': ' + t.slice(0, 200))); }
      return await pr;
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/event-stream')) {
      pumpSse(res, false).then(() => {
        setTimeout(() => {
          const p = pending.get(id);
          if (p) { pending.delete(id); p.reject(new Error('ACP 响应流已结束但未收到结果: ' + method)); }
        }, 400);
      });
    } else {
      res.text().then(async (t) => {
        try {
          const msg = JSON.parse(t);
          const items = Array.isArray(msg) ? msg : [msg];
          for (const item of items) await handleMessage(item);
        } catch {
          const p = pending.get(id);
          if (p) { pending.delete(id); p.reject(new Error('ACP 响应格式异常: ' + t.slice(0, 160))); }
        }
        const p = pending.get(id);
        if (p) { pending.delete(id); p.reject(new Error('ACP 响应未包含请求 ' + method + ' 的结果')); }
      }).catch((e) => {
        const p = pending.get(id);
        if (p) { pending.delete(id); p.reject(e); }
      });
    }
    return await pr;
  }

  function onUpdate(fn) {
    updateHandlers.add(fn);
    return () => updateHandlers.delete(fn);
  }

  function close() {
    if (closed) return;
    closed = true;
    if (sseAbort) { try { sseAbort.abort(); } catch {} }
    rejectPending('ACP 连接已关闭');
  }

  return { connect, request, notify, onUpdate, close, get connId() { return connId; } };
}

module.exports = { makeAcp };

'use strict';
/**
 * 豆包工作适配器：通过 CDP 驱动真实客户端（新建工作任务 → 输入 → 发送 → 抓取回复）
 * 注意：每次发送都会真实调用豆包工作，消耗账户 AI 额度。
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('./config.cjs');
const models = require('./models.cjs');
const { listTargets, connect, evaluate, mouseClick } = require('./cdp.cjs');
const { sleep, normText, appendLog, isProcessRunning, errMsg } = require('./util.cjs');

const DATA_DIR = config.dataDir;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
const LOG_FILE = path.join(DATA_DIR, 'server.log');
const log = (...args) => appendLog(LOG_FILE, '[doubao]', ...args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));

const PORT = config.doubao.port;

function pickTarget(t) {
  return t.type === 'page' && /doubaowork-chat/.test(t.url || '') && !/background|cross-site/i.test(t.url || '');
}

async function status() {
  const proc = await isProcessRunning('DoubaoWork.exe');
  let cdp = false;
  let page = false;
  try {
    const list = await listTargets(PORT, 1200);
    cdp = true;
    page = !!list.find(pickTarget);
  } catch {}
  return { key: 'doubao', name: '豆包工作', process: proc, cdp, page, ready: page, port: PORT, exeFound: !!config.doubao.exe && fs.existsSync(config.doubao.exe) };
}

async function ensureRunning(onEvent) {
  let st = await status();
  if (st.ready) return;
  if (!st.cdp) {
    if (st.process) {
      throw new Error('豆包工作正在运行，但未开启自动化端口（' + PORT + '）。请从系统托盘完全退出豆包工作后重试，协同台会自动重新启动它。');
    }
    if (!config.doubao.exe || !fs.existsSync(config.doubao.exe)) {
      throw new Error('未找到豆包工作程序。请先安装并登录豆包工作，或参考 config.example.json 在 config.local.json 中配置 doubao.exe。');
    }
    if (onEvent) onEvent({ phase: '正在启动豆包工作（首次约 10 秒）…' });
    const workDir = config.doubao.workDir;
    try { fs.mkdirSync(workDir, { recursive: true }); } catch {}
    const child = spawn(config.doubao.exe, [`--remote-debugging-port=${PORT}`, '--remote-allow-origins=*'], {
      cwd: workDir, detached: true, stdio: 'ignore', windowsHide: false,
    });
    child.unref();
    log('launched: ' + config.doubao.exe + ' (cwd=' + workDir + ')');
  } else if (onEvent) {
    onEvent({ phase: '等待豆包工作页面加载…' });
  }
  for (let i = 0; i < 65; i++) {
    await sleep(800);
    st = await status();
    if (st.ready) return;
  }
  throw new Error('豆包工作启动超时：未检测到可用的聊天页面（CDP ' + PORT + '）。请手动打开豆包工作后重试。');
}

async function connectWithRetry(retries = 8) {
  return await connect(PORT, pickTarget, { retries, retryDelayMs: 600 });
}

const SNAP_EXPR = String.raw`(() => {
  const q = (s, r) => (r || document).querySelector(s);
  const qa = (s, r) => Array.from((r || document).querySelectorAll(s));
  const msgs = qa('[data-testid=message-list] [data-testid=union_message]').map(m => {
    const u = q('[data-testid=send_message]', m);
    const a = q('[data-testid=receive_message]', m);
    let text = '';
    if (a) { text = qa('[data-testid=message_text_content]', a).map(x => (x.innerText || '').trim()).filter(Boolean).join('\n'); }
    else if (u) { text = (u.innerText || '').replace(/\n+/g, ' ').trim(); }
    return { k: u ? 'u' : (a ? 'a' : '?'), text: text };
  });
  const editor = q('.tiptap');
  const inputRoot = q('[data-testid=chat_input]');
  const sendBtn = q('[data-testid=chat_input_send_button]') || q('[data-testid=chat_input] [data-testid=chat_input_send_button]');
  const ctrlBtns = inputRoot ? qa('button, [role=button]', inputRoot) : [];
  const btnInfo = ctrlBtns.map(b => ({ id: b.getAttribute('data-testid') || '', label: b.getAttribute('aria-label') || '', txt: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 12), dis: !!b.disabled || b.getAttribute('aria-disabled') === 'true' }));
  const stop = btnInfo.some(b => /stop|abort|停止|中止/i.test(b.id + ' ' + b.label + ' ' + b.txt));
  return JSON.stringify({
    href: location.href, title: document.title || '',
    hasList: !!q('[data-testid=message-list]'), hasEditor: !!editor,
    editorText: editor ? (editor.innerText || '').replace(/[\u200B\uFEFF]/g, '').trim() : '',
    msgs: msgs,
    send: sendBtn ? { label: sendBtn.getAttribute('aria-label') || '', disabled: !!sendBtn.disabled || sendBtn.getAttribute('aria-disabled') === 'true' } : null,
    stop: stop, btns: btnInfo
  });
})()`;

async function snap(c) {
  const raw = await evaluate(c, SNAP_EXPR);
  if (typeof raw !== 'string' || !raw) throw new Error('页面快照为空');
  return JSON.parse(raw);
}

async function safeSnap(c) {
  try { return await snap(c); } catch { return null; }
}

async function clickNewTask(c) {
  const raw = await evaluate(c, `(() => {
    const d = document.querySelector('[data-testid=create_office_task_button]');
    if (!d) return '';
    const b = d.querySelector('[role=button]') || d;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return '';
    return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]);
  })()`);
  if (!raw) return false;
  const [x, y] = JSON.parse(raw);
  await mouseClick(c, x, y);
  return true;
}

// ---------------------------------------------------------------------------
// 模型选择：发送前读取按钮当前模型，需要时在模型下拉菜单里切换到本轮选定模型并校验
// ---------------------------------------------------------------------------
const READ_MODEL_BTN = `(() => {
  const b = document.querySelector('[data-testid=chat_input_action_model]');
  if (!b) return JSON.stringify({ exists: false, name: '', suffix: '', text: '' });
  const nameEl = b.querySelector('span.absolute span.truncate') || b.querySelector('span.truncate');
  const suffixEl = nameEl && nameEl.nextElementSibling ? nameEl.nextElementSibling : null;
  return JSON.stringify({
    exists: true,
    name: nameEl ? (nameEl.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    suffix: suffixEl ? (suffixEl.textContent || '').replace(/\\s+/g, ' ').trim() : '',
    text: (b.innerText || '').replace(/\\s+/g, ' ').trim(),
  });
})()`;

async function readModelButton(c) {
  try {
    const raw = await evaluate(c, READ_MODEL_BTN);
    return raw ? JSON.parse(raw) : { exists: false, name: '', suffix: '', text: '' };
  } catch { return { exists: false, name: '', suffix: '', text: '' }; }
}

async function closeModelMenus(c) {
  for (let i = 0; i < 4; i++) {
    let n = 0;
    try {
      n = Number(await evaluate(c, `[...document.querySelectorAll('[role=menu]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length`));
    } catch { return; }
    if (!n) return;
    try {
      await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    } catch {}
    await sleep(240);
  }
}

function notSentError(message) {
  const err = new Error(message + '（未发送消息、未消耗额度）');
  err.notSent = true;
  return err;
}

async function switchModelUi(c, target) {
  const posRaw = await evaluate(c, `(() => {
    const b = document.querySelector('[data-testid=chat_input_action_model]');
    if (!b) return '';
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return '';
    return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  })()`);
  if (!posRaw) throw notSentError('未找到豆包工作的模型选择按钮，无法切换到模型「' + target + '」');
  const pos = JSON.parse(posRaw);
  await mouseClick(c, pos.x, pos.y);

  const findExpr = `(() => {
    const target = ${JSON.stringify(target)};
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const menus = [...document.querySelectorAll('[role=menu]')].filter(vis);
    if (!menus.length) return 'no-menu';
    for (const menu of menus) {
      const items = [...menu.querySelectorAll('[role^=menuitem]')].filter(vis);
      for (const el of items) {
        const nameEl = el.querySelector('span.truncate');
        const name = nameEl ? (nameEl.textContent || '').trim() : '';
        if (name === target) {
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          return JSON.stringify({ x: r.x + Math.min(r.width / 2, 100), y: r.y + Math.min(r.height / 2, 16) });
        }
      }
    }
    return 'not-found';
  })()`;

  let pickRaw = '';
  let clicked = false;
  for (let i = 0; i < 24; i++) {
    await sleep(160);
    pickRaw = await evaluate(c, findExpr);
    if (pickRaw && pickRaw !== 'no-menu' && pickRaw !== 'not-found') {
      const p = JSON.parse(pickRaw);
      await mouseClick(c, p.x, p.y);
      clicked = true;
      break;
    }
    if (pickRaw === 'not-found' && i >= 6) break;
  }
  if (!clicked) {
    await closeModelMenus(c);
    const cur = await readModelButton(c);
    if (pickRaw === 'no-menu') throw notSentError('未能打开豆包工作的模型菜单，无法切换到模型「' + target + '」');
    throw notSentError('豆包工作当前模型菜单里找不到模型「' + target + '」（当前显示「' + (cur.name || '未知') + '」），请到模型设置里重新选择');
  }
  await sleep(850);
  await closeModelMenus(c);
  let after = null;
  for (let i = 0; i < 15; i++) {
    after = await readModelButton(c);
    if (after && after.name === target) return after;
    await sleep(200);
  }
  await closeModelMenus(c);
  throw notSentError('豆包工作未能切换到模型「' + target + '」（当前显示「' + ((after && after.name) || '未知') + '」）');
}

/** 在发送消息之前确保豆包工作当前模型 == 本轮选定模型；任何失败都在发送前抛错，避免误用模型扣额度 */
async function ensureModel(c, targetModel, onEvent) {
  const target = String(targetModel || '').trim() || models.defaultModel('doubao');
  let info = null;
  for (let i = 0; i < 30; i++) {
    info = await readModelButton(c);
    if (info && info.exists && info.name) break;
    await sleep(200);
  }
  if (!info || !info.exists || !info.name) throw notSentError('未找到豆包工作的模型选择按钮，无法确认当前模型');
  if (info.name === target) return info;
  log('model switch: ' + info.name + ' -> ' + target);
  if (onEvent) onEvent({ phase: '切换豆包模型到「' + target + '」…' });
  const after = await switchModelUi(c, target);
  log('model switched -> ' + after.name + (after.suffix ? ' ' + after.suffix : ''));
  if (onEvent) onEvent({ phase: '模型已就绪：' + after.name, meta: { model: after.name } });
  return after;
}

async function typePrompt(c, prompt) {
  const want = normText(prompt).slice(0, 14);
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await evaluate(c, `(() => {
      const e = document.querySelector('.tiptap');
      if (!e) return '';
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      if (r.width < 10) return '';
      return JSON.stringify([r.x + r.width / 2, r.y + Math.min(16, r.height / 2)]);
    })()`);
    if (!raw) { await sleep(350); continue; }
    const [x, y] = JSON.parse(raw);
    await mouseClick(c, x, y);
    await sleep(180);
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 });
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
    await sleep(60);
    await c.send('Input.insertText', { text: prompt });
    await sleep(500);
    const s = await safeSnap(c);
    if (s && normText(s.editorText).includes(want)) return s;
    log('typePrompt attempt ' + attempt + ' mismatch, editor len=' + (s ? s.editorText.length : 'null'));
  }
  throw new Error('无法把指令写入豆包工作输入框（编辑器内容与预期不一致）');
}

async function clickSendButton(c) {
  let info = null;
  for (let i = 0; i < 15; i++) {
    const raw = await evaluate(c, `(() => {
      const b = document.querySelector('[data-testid=chat_input] [data-testid=chat_input_send_button]') || document.querySelector('[data-testid=chat_input_send_button]');
      if (!b) return '';
      const r = b.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return '';
      return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2, dis: !!b.disabled || b.getAttribute('aria-disabled') === 'true' });
    })()`);
    if (raw) {
      info = JSON.parse(raw);
      if (!info.dis) break;
    }
    await sleep(200);
  }
  if (!info) throw new Error('未找到豆包工作的发送按钮');
  if (info.dis) throw new Error('豆包工作发送按钮不可用');
  await mouseClick(c, info.x, info.y);
  return true;
}

function findOurIndex(msgs, head) {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.k === 'u' && normText(m.text).includes(head)) return i;
  }
  return -1;
}

function replyAfter(msgs, idx) {
  const slice = idx >= 0 ? msgs.slice(idx + 1) : msgs;
  return slice.filter((m) => m.k === 'a').map((m) => (m.text || '').trim()).filter(Boolean).join('\n\n').trim();
}

async function run({ prompt, onEvent = () => {}, timeoutMs = config.doubao.timeoutMs, model = '' } = {}) {
  const t0 = Date.now();
  onEvent({ phase: '检查豆包工作…' });
  try { await ensureRunning(onEvent); } catch (e) { if (e && typeof e === 'object') e.notSent = true; throw e; }
  let c;
  try { c = await connectWithRetry(); } catch (e) { if (e && typeof e === 'object') e.notSent = true; throw e; }
  try {
    try { await c.send('Page.bringToFront'); } catch {}
    try { await c.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}

    let modelInfo = null;
    let reset = false;
    try {
      onEvent({ phase: '正在新建工作任务…' });
      const clickedNew = await clickNewTask(c);
      if (clickedNew) {
        for (let i = 0; i < 18; i++) {
          await sleep(300);
          const s = await safeSnap(c);
          if (s && s.hasEditor && s.msgs.length === 0) { reset = true; break; }
        }
      }
      log('new-task clicked=' + clickedNew + ' reset=' + reset);
      if (!reset) {
        const s = await safeSnap(c);
        if (!s || !s.hasEditor) throw new Error('豆包工作输入框未就绪（请确认应用已登录并停留在对话页）');
      }

      // 先确认/切换模型（失败会在输入与发送前中止，不会消耗额度），再写入指令
      modelInfo = await ensureModel(c, model, onEvent);
      log('model ready: ' + modelInfo.name + (modelInfo.suffix ? ' ' + modelInfo.suffix : ''));

      onEvent({ phase: '正在把指令写进豆包工作…' });
      const typed = await typePrompt(c, prompt);
      log('typed, editor chars=' + typed.editorText.length + ', url=' + typed.href);
    } catch (e) {
      if (e && typeof e === 'object') e.notSent = true;
      throw e;
    }

    onEvent({ phase: '已发送，等待豆包工作回复…' });
    try {
      await clickSendButton(c);
    } catch (e) {
      if (e && typeof e === 'object') e.notSent = true;
      throw e;
    }

    const head = normText(prompt).slice(0, 12);
    const started = Date.now();
    let firstSeenAt = 0;
    let lastReply = '';
    let lastChange = 0;
    let sawUser = false;
    let resendTried = false;
    let lastBtnSig = '';

    while (Date.now() - started < timeoutMs) {
      await sleep(350);
      let s;
      try {
        s = await snap(c);
      } catch (e) {
        // 页面跳转（新对话生成 URL）时执行上下文会短暂失效：重连后继续
        try { c.close(); } catch {}
        try { c = await connectWithRetry(10); } catch {}
        continue;
      }

      const btnSig = s.btns.map((b) => (b.id || b.label || b.txt || '?') + (b.dis ? '(d)' : '')).join('|');
      if (btnSig !== lastBtnSig) {
        lastBtnSig = btnSig;
        log('btns: ' + btnSig + ' stop=' + s.stop + ' msgs=' + s.msgs.length + ' url=' + s.href);
      }

      const idx = findOurIndex(s.msgs, head);
      if (idx >= 0) sawUser = true;

      if (!sawUser) {
        const waited = Date.now() - started;
        if (!resendTried && waited > 5000) {
          const nowSnap = await safeSnap(c);
          if (nowSnap && normText(nowSnap.editorText).includes(head)) {
            resendTried = true;
            log('user bubble not found after 5s and editor still has text -> click send again');
            try { await clickSendButton(c); } catch {}
          }
        }
        if (waited > 25000) throw new Error('豆包工作未显示已发送的指令，请检查应用状态后重试。');
        continue;
      }

      const reply = replyAfter(s.msgs, idx);
      if (!reply) continue;
      const now = Date.now();
      if (!firstSeenAt) {
        firstSeenAt = now;
        lastChange = now;
        log('first reply after ' + ((now - started) / 1000).toFixed(1) + 's');
      }
      if (reply !== lastReply) {
        lastReply = reply;
        lastChange = now;
        onEvent({ phase: '接收豆包回复中', text: reply });
      }
      // 生成过程中：发送按钮仍在但为 disabled（或出现停止按钮）；生成结束后按钮消失或恢复可用
      const idleUi = !s.stop && (!s.send || !s.send.disabled);
      const strongIdle = s.send === null;
      if (idleUi && now - firstSeenAt >= 800 && now - lastChange >= (strongIdle ? 1000 : 2800)) {
        await sleep(600);
        const s2 = await safeSnap(c);
        const idle2 = s2 && !s2.stop && (!s2.send || !s2.send.disabled);
        if (idle2) {
          const idx2 = findOurIndex(s2.msgs, head);
          const reply2 = replyAfter(s2.msgs, idx2);
          if (reply2 && reply2 === reply) {
            log('done after ' + ((Date.now() - started) / 1000).toFixed(1) + 's, chars=' + reply.length + ', title=' + (s2.title || ''));
            onEvent({ phase: '已完成', text: reply });
            return {
              text: reply,
              meta: {
                title: s2.title || s.title || '', elapsedMs: Date.now() - started, reset,
                model: modelInfo ? modelInfo.name : (model || models.defaultModel('doubao')),
                modelSuffix: modelInfo ? modelInfo.suffix : '',
              },
            };
          }
          if (reply2 && reply2 !== reply) {
            lastReply = reply2;
            lastChange = Date.now();
            onEvent({ phase: '接收豆包回复中', text: reply2 });
          }
        }
      }
    }
    const err = new Error('等待豆包工作回复超时（' + Math.round(timeoutMs / 1000) + ' 秒）');
    err.partialText = lastReply || '';
    throw err;
  } finally {
    try { c.close(); } catch {}
  }
}

module.exports = { status, ensureRunning, run, PORT };

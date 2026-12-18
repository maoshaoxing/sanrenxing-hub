'use strict';
/**
 * 自检 2：在临时数据目录 + 随机空闲端口启动一个隔离实例，验证本地接口与安全限制。
 * 不会调用任何付费 AI（不触发 dispatch / synthesize），不会影响正在运行的协同台。
 * 运行：npm run selftest（或 node scripts/selftest.cjs）
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function rawRequest({ port, method = 'GET', path: urlPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('请求超时')));
    if (body !== null) req.write(body);
    req.end();
  });
}

async function req(port, method, urlPath, body) {
  const headers = {};
  let payload = null;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  const r = await rawRequest({ port, method, path: urlPath, headers, body: payload });
  let json = null;
  try { json = JSON.parse(r.text); } catch {}
  return { ...r, json };
}

const checks = [];
function assert(cond, msg) {
  if (!cond) throw new Error('断言失败：' + msg);
  checks.push(msg);
  console.log('  [通过] ' + msg);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sanrenxing-selftest-'));
  const port = await freePort();
  let child;
  let output = '';
  try {
    child = spawn(process.execPath, [path.join(root, 'server.cjs')], {
      cwd: root,
      env: { ...process.env, HUB_PORT: String(port), HUB_DATA_DIR: tmp },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });

    let ping = null;
    for (let i = 0; i < 60; i++) {
      await sleep(150);
      if (child.exitCode !== null) throw new Error('服务提前退出（退出码 ' + child.exitCode + '）：' + output.slice(-500));
      try {
        const r = await req(port, 'GET', '/api/ping');
        if (r.status === 200 && r.json && r.json.ok) { ping = r.json; break; }
      } catch {}
    }
    if (!ping) throw new Error('服务启动超时：' + output.slice(-500));

    console.log(`\n隔离实例已启动：http://127.0.0.1:${port}/ 数据目录：${tmp}\n`);

    assert(ping.app === 'sanrenxing-hub' && ping.port === port && ping.pid === child.pid, '/api/ping 返回正确端口与 PID');
    const rt = JSON.parse(fs.readFileSync(path.join(tmp, 'runtime.json'), 'utf8'));
    assert(rt.port === port && rt.pid === child.pid, 'runtime.json 写入临时数据目录');

    const index = await req(port, 'GET', '/');
    assert(index.status === 200 && index.text.includes('三人行协同台') && index.text.includes('新对话'), '首页可访问且包含标题与新对话按钮');
    assert(index.text.includes('id="setupBanner"') && index.text.includes('id="detailsToggle"'), '首页包含依赖提示条与细节开关');
    assert((await req(port, 'GET', '/app.js')).status === 200, '/app.js 可访问');
    assert((await req(port, 'GET', '/style.css')).status === 200, '/style.css 可访问');

    const state = await req(port, 'GET', '/api/state');
    assert(state.status === 200 && state.json && state.json.run === null, '/api/state 初始 run 为空');
    assert(Array.isArray(state.json.order) && state.json.order.join(',') === 'opencode,doubao,workbuddy', '/api/state 返回成员顺序');
    assert(state.json.meta && state.json.meta.doubao && state.json.meta.doubao.cost.includes('额度'), '成员费用说明包含额度提示');
    assert(state.json.apps && state.json.apps.opencode && state.json.apps.doubao && state.json.apps.workbuddy, '/api/state 返回三个应用状态');

    const apps = await req(port, 'GET', '/api/apps');
    assert(apps.status === 200 && apps.json && apps.json.ok && apps.json.apps, '/api/apps 可访问');
    const appsForce = await req(port, 'GET', '/api/apps?force=1');
    assert(appsForce.status === 200 && appsForce.json && appsForce.json.apps, '/api/apps?force=1 支持强制重新检测');

    assert((await req(port, 'POST', '/api/dispatch', {})).status === 400, '空指令派发返回 400');
    assert((await req(port, 'POST', '/api/dispatch', { text: 'test', agents: { opencode: false, doubao: false, workbuddy: false } })).status === 400, '全部成员取消勾选时返回 400 且不调用任何成员');
    assert((await req(port, 'POST', '/api/synthesize', {})).status === 400, '无结果时整合返回 400');

    const newEmpty = await req(port, 'POST', '/api/new', {});
    assert(newEmpty.status === 200 && newEmpty.json && newEmpty.json.ok, '无结果时 /api/new 返回成功（不调用 AI）');
    assert(!fs.existsSync(path.join(tmp, 'last-run.json')), '/api/new 不会创建 last-run.json');

    const fileBad = await req(port, 'GET', '/api/file?path=' + encodeURIComponent('C:\\Windows\\win.ini'));
    assert(fileBad.status === 403, '/api/file 拒绝 WorkBuddy 目录之外的路径');
    const revealBad = await req(port, 'POST', '/api/reveal', { path: 'C:\\Windows\\win.ini' });
    assert(revealBad.status === 403, '/api/reveal 拒绝 WorkBuddy 目录之外的路径');

    const badHost = await rawRequest({ port, path: '/api/ping', headers: { Host: 'evil.example' } });
    assert(badHost.status === 403, '非本机 Host 请求被拒绝（403）');

    assert((await req(port, 'GET', '/no-such-page')).status === 404, '未知路径返回 404');
    assert(child.exitCode === null, '测试期间服务保持运行');
    console.log(`\n自检全部通过（${checks.length} 项）。\n`);
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill(); } catch {}
      await sleep(300);
      if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch {} }
    }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error('\n自检失败：' + (e && e.message || e) + '\n');
  process.exit(1);
});

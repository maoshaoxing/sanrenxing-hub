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
    assert(index.text.includes('id="modelMenu"') && index.text.includes('id="modelPanel"') && index.text.includes('团队章程'), '首页包含模型设置入口与团队协作说明');
    assert((await req(port, 'GET', '/app.js')).status === 200, '/app.js 可访问');
    assert((await req(port, 'GET', '/style.css')).status === 200, '/style.css 可访问');

    const state = await req(port, 'GET', '/api/state');
    assert(state.status === 200 && state.json && state.json.run === null, '/api/state 初始 run 为空');
    assert(Array.isArray(state.json.order) && state.json.order.join(',') === 'opencode,doubao,workbuddy', '/api/state 返回成员顺序');
    assert(state.json.meta && state.json.meta.doubao && state.json.meta.doubao.cost.includes('额度'), '成员费用说明包含额度提示');
    assert(state.json.apps && state.json.apps.opencode && state.json.apps.doubao && state.json.apps.workbuddy, '/api/state 返回三个应用状态');
    assert(state.json.meta.opencode.model.free === true && state.json.meta.doubao.model.multiplier === 0.01 && state.json.meta.workbuddy.model.free === true, '默认模型保持 OpenCode 免费 / 豆包 0.01x / WorkBuddy 免费');
    const stModels = state.json.models && state.json.models.agents;
    assert(stModels && stModels.opencode && stModels.doubao && stModels.workbuddy, '/api/state 返回三位成员的模型设置');
    assert(stModels.opencode.options.length >= 9 && stModels.doubao.options.length === 19 && stModels.workbuddy.options.length === 21, '模型目录包含三位成员的可选模型（9+ / 19 / 21）');
    assert(stModels.doubao.selected === 'DeepSeek V4.1 Flash' && stModels.workbuddy.selected === 'hy4flash-free' && stModels.opencode.selected === 'opencode/deepseek-v4.1-flash-free', '三位成员默认选中模型正确');
    assert(stModels.opencode.options.some((o) => o.id === 'opencode/deepseek-v4.1-flash-free' && o.free && o.isDefault), 'OpenCode 默认免费模型标注正确');
    assert(stModels.doubao.options.some((o) => o.id === 'Step 5' && !o.free && o.multiplier === 0.38), '豆包模型目录带倍率信息');
    assert(stModels.workbuddy.options.some((o) => o.id === 'deep-model' && !o.free && o.multiplier === 1) && !stModels.workbuddy.options.some((o) => String(o.id).startsWith('custom-local:')), 'WorkBuddy 目录只含内置模型且带倍率');

    const modelsGet = await req(port, 'GET', '/api/models');
    assert(modelsGet.status === 200 && modelsGet.json && modelsGet.json.ok && modelsGet.json.agents, 'GET /api/models 可访问');
    assert((await req(port, 'POST', '/api/models', {})).status === 400, '模型设置缺成员返回 400');
    assert((await req(port, 'POST', '/api/models', { agent: 'nobody', model: 'x' })).status === 400, '模型设置未知成员返回 400');
    assert((await req(port, 'POST', '/api/models', { agent: 'doubao', model: '不存在的模型' })).status === 400, '豆包工作切到不支持模型返回 400');
    assert((await req(port, 'POST', '/api/models', { agent: 'workbuddy', model: 'custom-local:glm-4.7-flash' })).status === 400, 'WorkBuddy 拒绝内置目录之外的模型');
    assert((await req(port, 'POST', '/api/models', { agent: 'opencode', model: 'bad id!' })).status === 400, 'OpenCode 拒绝格式非法的模型 ID');

    const mDoubao = await req(port, 'POST', '/api/models', { agent: 'doubao', model: 'Step 5' });
    assert(mDoubao.status === 200 && mDoubao.json.ok && mDoubao.json.agents.doubao.selected === 'Step 5' && !mDoubao.json.agents.doubao.isDefault, '豆包工作可切换到 Step 5');
    assert(mDoubao.json.meta.doubao.cost.includes('0.38x') && mDoubao.json.meta.doubao.tone === 'paid', '豆包切换后费用说明动态更新为 0.38x');
    const savedFile = path.join(tmp, 'model-settings.json');
    const savedJson = JSON.parse(fs.readFileSync(savedFile, 'utf8'));
    assert(savedJson.models && savedJson.models.doubao === 'Step 5', '模型设置写入隔离数据目录的 model-settings.json');
    const mWb = await req(port, 'POST', '/api/models', { agent: 'workbuddy', model: 'deep-model' });
    assert(mWb.status === 200 && mWb.json.meta.workbuddy.cost.includes('扣积分') && mWb.json.meta.workbuddy.tone === 'paid', 'WorkBuddy 切到非免费模型后费用提示变为扣积分');
    const mOcPaid = await req(port, 'POST', '/api/models', { agent: 'opencode', model: 'anthropic/claude-sonnet-4-5' });
    assert(mOcPaid.status === 200 && mOcPaid.json.meta.opencode.cost.includes('可能计费') && mOcPaid.json.agents.opencode.descriptor.free === false, 'OpenCode 支持自定义可能计费的模型 ID');
    const mOcFree = await req(port, 'POST', '/api/models', { agent: 'opencode', model: 'openrouter/demo:free' });
    assert(mOcFree.status === 200 && mOcFree.json.meta.opencode.cost.includes('免费') && mOcFree.json.meta.opencode.tone === 'free', 'OpenCode 自定义模型名含 free 时标注免费');
    const mPersist = await req(port, 'GET', '/api/models');
    assert(mPersist.json.agents.doubao.selected === 'Step 5' && mPersist.json.agents.workbuddy.selected === 'deep-model' && mPersist.json.agents.opencode.selected === 'openrouter/demo:free', '模型设置通过 GET /api/models 持久化读回');
    const mResetOne = await req(port, 'POST', '/api/models', { agent: 'doubao', model: '' });
    assert(mResetOne.status === 200 && mResetOne.json.agents.doubao.selected === 'DeepSeek V4.1 Flash' && mResetOne.json.agents.doubao.isDefault && mResetOne.json.meta.doubao.cost.includes('0.01x'), '单独恢复豆包默认模型生效');
    assert(mResetOne.json.agents.workbuddy.selected === 'deep-model', '恢复单个成员默认不影响其他成员的自定义模型');
    const mResetAll = await req(port, 'POST', '/api/models', { reset: true });
    assert(mResetAll.status === 200 && Object.values(mResetAll.json.agents).every((a) => a.isDefault) && mResetAll.json.meta.workbuddy.cost.includes('免费'), '全部恢复默认模型生效');
    const mRefresh = await req(port, 'POST', '/api/models/refresh');
    assert(mRefresh.status === 200 && mRefresh.json.ok && mRefresh.json.agents.opencode.discovery, 'POST /api/models/refresh 只读刷新 OpenCode 目录可访问');

    const prompts = require(path.join(root, 'lib', 'prompts.cjs'));
    const teamPrompts = prompts.buildPrompts('团队测试需求', { opencode: true, doubao: true, workbuddy: false }, {});
    assert(['opencode', 'doubao', 'workbuddy'].every((id) => teamPrompts[id].includes('【团队章程 · 我们是一个团队】')), '每位成员提示词都注入同一份团队章程');
    assert(teamPrompts.opencode.includes('【本轮团队名册】') && teamPrompts.opencode.includes('豆包工作') && !teamPrompts.opencode.includes('WorkBuddy'), '成员提示词只列本轮实际参与的团队成员');
    assert(['opencode', 'doubao', 'workbuddy'].every((id) => teamPrompts[id].includes('交接给团队整合：')), '每位成员提示词都要求写给团队整合者的交接');
    assert(teamPrompts.doubao.includes('本轮没有文件交付成员'), '没有 WorkBuddy 时调研成员不虚构文件交付');
    const synthRun = {
      id: 'selftest', text: '团队测试需求', models: {},
      agents: {
        opencode: { status: 'done', text: '【OC 规划正文】', files: [] },
        doubao: { status: 'done', text: '【DB 调研正文】', files: [] },
        workbuddy: { status: 'error', text: '失败成员不应出现', files: [] },
      },
    };
    const synthPrompt = prompts.buildSynthesisPrompt(synthRun, {});
    assert(synthPrompt.includes('团队整合者') && synthPrompt.includes('OC 规划正文') && synthPrompt.includes('DB 调研正文') && !synthPrompt.includes('失败成员不应出现'), '整合提示词按实际完成成员动态生成');
    assert(synthPrompt.includes('本轮没有文件交付成员') && !synthPrompt.includes('WorkBuddy 列出的产出文件'), '没有完成文件交付时不要求引用文件');
    const synthRunAll = JSON.parse(JSON.stringify(synthRun));
    synthRunAll.agents.workbuddy = { status: 'done', text: '【WB 交付正文】', files: [{ name: '茶歇清单.md', path: 'x' }] };
    const synthAll = prompts.buildSynthesisPrompt(synthRunAll, {});
    assert(synthAll.includes('产出文件：茶歇清单.md') && synthAll.includes('WorkBuddy 列出的产出文件已真实保存') && synthAll.includes('交接给团队整合'), '有文件交付时整合提示词包含文件名与真实文件说明');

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

'use strict';
/**
 * 成员大模型目录与选择持久化（不调用任何 AI，也不产生费用）
 *
 * - 每个成员（OpenCode / 豆包工作 / WorkBuddy）各自选择模型，保存在运行数据目录的 model-settings.json
 * - 只记录“覆盖项”：没有保存过的成员使用 config 里的默认模型；恢复默认即删除覆盖项
 * - OpenCode：内置免费模型 + 可选自定义 provider/model；可通过本机 `opencode-cli models` 只读刷新目录
 * - 豆包工作 / WorkBuddy：使用实测可用的模型目录，派发时在真正发送前校验并切换，失败则中止且不消耗额度
 */
const fs = require('fs');
const path = require('path');
const config = require('./config.cjs');
const opencode = require('./opencode.cjs');
const { errMsg } = require('./util.cjs');

const AGENTS = ['opencode', 'doubao', 'workbuddy'];
const SETTINGS_VERSION = 1;
const DOUBAO_DEFAULT_MODEL = 'DeepSeek V4.1 Flash';

function isFreeId(id) {
  return /(^|[/:._-])free($|[/:._-])/i.test(String(id || ''));
}

// ---------------------------------------------------------------------------
// 模型目录（顺序即界面展示顺序；默认模型会在界面里置顶并标注）
// ---------------------------------------------------------------------------
const oc = (id, name) => ({
  id, name, free: true, multiplier: null, note: '免费', tag: null,
  costHint: 'OpenCode 免费模型，实测费用 $0（以实际账单为准）',
});

const OPENCODE_CATALOG = [
  oc('opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash'),
  oc('opencode/flint-v1.1-free', 'Flint v1.1'),
  oc('opencode/hy4-flash-free', 'Hy4 Flash'),
  oc('opencode/iceman-free', 'Iceman'),
  oc('opencode/mimo-v2.6-flash-free', 'MiMo v2.6 Flash'),
  oc('opencode/muse-ember-1.1-free', 'Muse Ember 1.1'),
  oc('opencode/nemotron-3.5-lightning-free', 'Nemotron 3.5 Lightning'),
  oc('opencode/nemotron-3.5-super-vl-free', 'Nemotron 3.5 Super VL'),
  oc('opencode/subq-savant-1.4-free', 'SubQ Savant 1.4'),
];

const db = (id, name, multiplier, tag = null) => ({
  id, name, free: false, multiplier, note: multiplier.toFixed(2) + 'x', tag,
  costHint: `每次真实调用按 ${multiplier.toFixed(2)}x 倍率消耗豆包工作 AI 额度`,
});

const DOUBAO_CATALOG = [
  db('DeepSeek V4.1 Flash', 'DeepSeek V4.1 Flash', 0.01, '1214 更新'),
  db('豆包 2.2 Turbo', '豆包 2.2 Turbo', 0.05, '限时优惠'),
  db('豆包 2.1 Lite', '豆包 2.1 Lite', 0.01, '限时优惠'),
  db('豆包 2.1 Pro', '豆包 2.1 Pro', 0.65, '升级'),
  db('Kimi K3.1 Pro 高速', 'Kimi K3.1 Pro 高速', 1.44),
  db('Kimi K3.1 Pro', 'Kimi K3.1 Pro', 0.95),
  db('Qwen 4 Max', 'Qwen 4 Max', 0.47),
  db('GLM 5.4', 'GLM 5.4', 0.80),
  db('DeepSeek V4 Pro', 'DeepSeek V4 Pro', 0.46),
  db('Kimi K3', 'Kimi K3', 1.48),
  db('GLM 5.3', 'GLM 5.3', 0.80),
  db('GLM 5.3 Flash', 'GLM 5.3 Flash', 0.08),
  db('Qwen 3.8 Max', 'Qwen 3.8 Max', 0.74),
  db('Qwen 3.8 Flash', 'Qwen 3.8 Flash', 0.05),
  db('MiniMax M4', 'MiniMax M4', 0.38),
  db('MiniMax M4 高速', 'MiniMax M4 高速', 0.76),
  db('MiMo V2.6 Pro', 'MiMo V2.6 Pro', 0.07),
  db('MiMo V2.6 Flash', 'MiMo V2.6 Flash', 0.03),
  db('Step 5', 'Step 5', 0.38),
];

const wb = (id, name, multiplier) => ({
  id, name, free: multiplier === 0, multiplier,
  note: (multiplier === 0 ? '免费 · ' : '') + 'x' + multiplier.toFixed(2), tag: null,
  costHint: multiplier === 0
    ? '免费模型（x0.00），不扣积分'
    : `按 x${multiplier.toFixed(2)} 倍率扣 WorkBuddy 积分（以客户端实际扣费为准）`,
});

const WORKBUDDY_CATALOG = [
  wb('hy4flash-free', 'Hy4 flash', 0),
  wb('fast-model', '快速', 0.15),
  wb('balanced-model', '均衡', 0.50),
  wb('deep-model', '极致', 1.00),
  wb('hy4std', 'Hy4', 0.29),
  wb('hy4flash', 'Hy4 flash', 0.03),
  wb('deepseek-v4.1-flash', 'DeepSeek-V4.1-Flash', 0.11),
  wb('minimax-m4', 'MiniMax-M4', 0.35),
  wb('minimax-m4-highspeed', 'MiniMax-M4-Highspeed', 0.70),
  wb('glm-5.4', 'GLM-5.4', 0.69),
  wb('glm-5.3', 'GLM-5.3', 0.69),
  wb('glm-5.3-flash', 'GLM-5.3-Flash', 0.08),
  wb('glm-5.2', 'GLM-5.2', 0.79),
  wb('space-bunny', 'Space-Bunny', 0.08),
  wb('minimax-m3.1-flash', 'MiniMax-M3.1-Flash', 0.08),
  wb('kimi-k3.1-pro', 'Kimi-K3.1-Pro', 0.97),
  wb('kimi-k3-1', 'Kimi-K3', 1.62),
  wb('kimi-k2.8-preview', 'Kimi-K2.8-Preview', 0.77),
  wb('deepseek-v4-pro', 'DeepSeek-V4-Pro', 0.51),
  wb('step-5', 'Step-5', 0.33),
  wb('mimo-v2.6-pro', 'Xiaomi MiMo-V2.6-Pro', 0.13),
];

// ---------------------------------------------------------------------------
// 描述与校验
// ---------------------------------------------------------------------------
function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

function defaultMap() {
  return { opencode: config.opencode.model, doubao: DOUBAO_DEFAULT_MODEL, workbuddy: config.workbuddy.model };
}

function defaultModel(agent) {
  return defaultMap()[agent];
}

/** 任何模型 ID 都能得到安全的展示描述（不抛错，供界面、提示词与旧记录兜底） */
function describe(agent, id) {
  const raw = String(id == null ? '' : id).trim();
  if (agent === 'opencode') {
    const known = OPENCODE_CATALOG.find((x) => x.id === raw);
    if (known) return { ...known };
    const free = isFreeId(raw);
    return {
      id: raw, name: raw || '未设置', free, multiplier: null,
      note: free ? '免费' : '可能计费', tag: null,
      costHint: free ? '名称含 free：按免费模型标注（以 OpenCode 实际账单为准）' : '可能按 OpenCode 官方规则计费（以实际账单为准）',
      custom: true,
    };
  }
  if (agent === 'doubao') {
    const known = DOUBAO_CATALOG.find((x) => x.id === raw);
    if (known) return { ...known };
    return {
      id: raw, name: raw || '未设置', free: false, multiplier: null, note: '按实际倍率', tag: null,
      costHint: '按豆包工作客户端实际倍率消耗 AI 额度', custom: true,
    };
  }
  if (agent === 'workbuddy') {
    const known = WORKBUDDY_CATALOG.find((x) => x.id === raw);
    if (known) return { ...known };
    const free = isFreeId(raw);
    return {
      id: raw, name: raw || '未设置', free, multiplier: null, note: free ? '免费' : '可能扣积分', tag: null,
      costHint: free ? '按免费模型标注（以 WorkBuddy 实际规则为准）' : '按 WorkBuddy 客户端实际规则扣积分', custom: true,
    };
  }
  throw badRequest('未知成员：' + agent);
}

function validateModel(agent, model) {
  if (!AGENTS.includes(agent)) throw badRequest('未知成员：' + agent);
  const s = String(model == null ? '' : model).trim();
  if (!s) return '';
  if (s.length > 120) throw badRequest('模型 ID 过长（最多 120 个字符）');
  if (agent === 'opencode') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._~-]*\/[A-Za-z0-9][A-Za-z0-9._~:/-]*$/.test(s)) {
      throw badRequest('OpenCode 模型 ID 格式应为 provider/model（仅支持字母、数字和 . _ - : / ~）');
    }
    return s;
  }
  const list = agent === 'doubao' ? DOUBAO_CATALOG : WORKBUDDY_CATALOG;
  if (!list.some((x) => x.id === s)) {
    throw badRequest('不支持的' + (agent === 'doubao' ? '豆包工作' : 'WorkBuddy') + '模型：' + s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// OpenCode 目录只读刷新（执行 `opencode-cli models`，不触发推理）
// ---------------------------------------------------------------------------
let ocDiscovery = { at: 0, ids: null, source: 'builtin', error: null, inflight: null };

async function refreshOpenCode(force = false) {
  if (ocDiscovery.inflight) return ocDiscovery.inflight;
  if (!force && ocDiscovery.at && Date.now() - ocDiscovery.at < 10 * 60 * 1000) return ocDiscovery;
  ocDiscovery.inflight = (async () => {
    try {
      const r = await opencode.listModelIds(8000);
      if (r.ok) {
        const free = r.ids.filter((id) => /^opencode\//.test(id) && isFreeId(id));
        if (free.length) {
          ocDiscovery = { at: Date.now(), ids: [...new Set(free)], source: 'cli', error: null, inflight: null };
          return ocDiscovery;
        }
      }
      ocDiscovery = { at: Date.now(), ids: null, source: 'builtin', error: r.error || '未在 OpenCode 目录中发现免费模型', inflight: null };
    } catch (e) {
      ocDiscovery = { at: Date.now(), ids: null, source: 'builtin', error: errMsg(e), inflight: null };
    }
    return ocDiscovery;
  })();
  return ocDiscovery.inflight;
}

// ---------------------------------------------------------------------------
// 设置持久化（运行数据目录下的 model-settings.json）
// ---------------------------------------------------------------------------
function settingsFile() {
  return path.join(config.dataDir, 'model-settings.json');
}

function readSaved() {
  let j;
  try { j = JSON.parse(fs.readFileSync(settingsFile(), 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; }
  const m = j && j.models && typeof j.models === 'object' && !Array.isArray(j.models) ? j.models : {};
  const out = {};
  for (const agent of AGENTS) {
    const v = typeof m[agent] === 'string' ? m[agent].trim() : '';
    if (!v) continue;
    try { out[agent] = validateModel(agent, v); } catch {}
  }
  return out;
}

function writeSaved(modelsMap) {
  const clean = {};
  for (const agent of AGENTS) {
    const v = modelsMap && typeof modelsMap[agent] === 'string' ? modelsMap[agent].trim() : '';
    if (v) clean[agent] = v;
  }
  const file = settingsFile();
  const payload = JSON.stringify({ version: SETTINGS_VERSION, updatedAt: new Date().toISOString(), models: clean }, null, 2) + '\n';
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    fs.writeFileSync(file, payload, 'utf8');
  }
}

/** 本轮生效的模型 ID 快照（已保存覆盖项 > config 默认值） */
function snapshot() {
  const d = defaultMap();
  const saved = readSaved();
  const out = {};
  for (const agent of AGENTS) out[agent] = saved[agent] || d[agent];
  return out;
}

function setSelection(agent, model) {
  if (!AGENTS.includes(agent)) throw badRequest('未知成员：' + agent);
  const raw = model == null ? '' : String(model).trim();
  const cur = readSaved();
  if (!raw) {
    delete cur[agent];
  } else {
    const val = validateModel(agent, raw);
    if (!val || val === defaultMap()[agent]) delete cur[agent];
    else cur[agent] = val;
  }
  writeSaved(cur);
  return getState();
}

function resetAll() {
  writeSaved({});
  return getState();
}

function rawOptions(agent) {
  if (agent === 'opencode') {
    const ids = ocDiscovery.ids && ocDiscovery.ids.length ? ocDiscovery.ids : OPENCODE_CATALOG.map((x) => x.id);
    const seen = new Set();
    const out = [];
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const known = OPENCODE_CATALOG.find((x) => x.id === id);
      if (known) { out.push({ ...known }); continue; }
      const d = describe('opencode', id);
      d.name = id.replace(/^opencode\//, '').replace(/-free$/i, '') || id;
      d.free = true; d.note = '免费';
      out.push(d);
    }
    return out;
  }
  const list = agent === 'doubao' ? DOUBAO_CATALOG : WORKBUDDY_CATALOG;
  return list.map((x) => ({ ...x }));
}

function optionsFor(agent, defaultId, selectedId) {
  const list = rawOptions(agent);
  const ensure = (id) => {
    if (!id) return;
    if (!list.some((x) => x.id === id)) list.unshift(describe(agent, id));
  };
  ensure(defaultId);
  ensure(selectedId);
  const di = list.findIndex((x) => x.id === defaultId);
  if (di > 0) { const [x] = list.splice(di, 1); list.unshift(x); }
  return list.map((o) => ({ ...o, isDefault: o.id === defaultId }));
}

function getState() {
  const defaults = defaultMap();
  const snap = snapshot();
  const agents = {};
  for (const agent of AGENTS) {
    const sel = snap[agent];
    const d = describe(agent, sel);
    agents[agent] = {
      selected: sel,
      defaultModel: defaults[agent],
      isDefault: sel === defaults[agent],
      descriptor: { ...d, isDefault: sel === defaults[agent] },
      options: optionsFor(agent, defaults[agent], sel),
      allowsCustom: agent === 'opencode',
    };
    if (agent === 'opencode') {
      agents[agent].discovery = {
        source: ocDiscovery.source, at: ocDiscovery.at || null,
        error: ocDiscovery.error || null, refreshing: !!ocDiscovery.inflight,
      };
    }
  }
  return { ok: true, agents };
}

module.exports = {
  AGENTS,
  DEFAULT_DOUBAO_MODEL: DOUBAO_DEFAULT_MODEL,
  isFreeId,
  defaultModel,
  describe,
  validateModel,
  refreshOpenCode,
  snapshot,
  setSelection,
  resetAll,
  getState,
};

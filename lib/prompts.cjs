'use strict';
/**
 * 团队提示词：把“我们是同一个团队”的章程、名册、分工与交接要求写进每位成员的指令。
 * - 只做字符串拼装，不调用任何模型，不会因为团队协作而增加 AI 调用次数
 * - 名册与整合板块都按本轮实际启用 / 实际完成的成员动态生成
 */
const models = require('./models.cjs');

const ORDER = ['opencode', 'doubao', 'workbuddy'];

const TEAM_ROLES = {
  opencode: {
    name: 'OpenCode',
    role: '总控 · 规划 · 技术方案',
    duty: '拆解需求、给出可执行方案与技术建议，并在最后汇总全队结果、形成最终答复',
    shortRole: '规划',
  },
  doubao: {
    name: '豆包工作',
    role: '调研 · 资料 · 内容初稿',
    duty: '整理事实资料与内容初稿，为团队提供准确、可引用的素材',
    shortRole: '调研',
  },
  workbuddy: {
    name: 'WorkBuddy',
    role: '办公交付 · 文件执行',
    duty: '把成果落成真实、可下载的办公文件，并完成交付汇报',
    shortRole: '交付',
  },
};

const TEAM_CHARTER = [
  '【团队章程 · 我们是一个团队】',
  '你是「三人行协同台」团队的一员：用户只提一句话需求，团队按分工并行开工，最后由团队整合者汇总成一份可直接采用的答复。请带着团队意识工作：',
  '1. 团队目标：对用户只交付一份完整、可直接采用的最终答复（以及真实可下载的交付文件），而不是各说各话。',
  '2. 协作原则：先把自己分内的事做到位，同时清楚队友各自负责什么；不重复队友的工作、不把任务推给队友，也不编造队友的数据、结论或文件。',
  '3. 交付口径：结论先行、要点清晰、依据具体，方便队友和整合者直接引用；不要输出寒暄、复述指令或反问。',
  '4. 交接意识：完成正文后另起一行写一句「交接给团队整合：…」，说明你的成果里哪些是团队最终答复必须保留的关键结论、素材或文件。',
].join('\n');

function activeIds(enabled, selfId) {
  return ORDER.filter((id) => id === selfId || !enabled || enabled[id] !== false);
}

function rosterLines(ids, selfId) {
  return ids.map((id) => {
    const r = TEAM_ROLES[id];
    return `- ${r.name}${id === selfId ? '（你）' : ''}｜${r.role}｜${r.duty}`;
  }).join('\n');
}

/** 面向成员的提示词；enabled 为本轮实际启用成员，snapshot 为本轮模型快照 */
function buildAgentPrompt(id, text, enabled, snapshot = {}) {
  const me = TEAM_ROLES[id];
  const ids = activeIds(enabled, id);
  const has = (x) => ids.includes(x);
  const parts = [];
  parts.push(`你是「三人行协同台」团队的 ${me.name}，团队角色是【${me.role}】。`);
  parts.push([
    `【本轮团队名册】`,
    rosterLines(ids, id),
    `本轮实际参与协作的就是以上 ${ids.length} 位成员；名册之外的成员本轮不在团队里，不要提及、不要等待，也不要声称他们产出过任何内容或文件。`,
  ].join('\n'));
  parts.push(TEAM_CHARTER);
  parts.push(`【用户的一句话需求】\n${text}`);

  if (id === 'opencode') {
    const lines = [];
    lines.push('【你的分工 · 总控规划】请直接输出你的专业成果：');
    lines.push('1. 需求拆解与关键判断（1-2 句）；');
    lines.push('2. 可执行方案 / 技术建议 / 行动步骤（分点，具体到能照着做，体现团队交付所需的完整度）；');
    if (has('doubao') || has('workbuddy')) {
      const mates = [];
      if (has('doubao')) mates.push('豆包工作负责调研与内容初稿');
      if (has('workbuddy')) mates.push('WorkBuddy 负责把成果落成可下载的办公文件');
      lines.push('3. 给队友的交接要点（只针对本轮实际参与的队友）：' + mates.join('；') + '。');
    } else {
      lines.push('3. 本轮团队只有你一位成员：请直接给出完整的行动建议与后续注意事项。');
    }
    lines.push('要求：中文，正文控制在 350 字以内；不要寒暄、不要复述指令、不要反问；'
      + (has('workbuddy')
        ? '你只负责规划与建议，不要创建、修改或保存任何文件，也不要声称已生成文件（交付文件由 WorkBuddy 负责）。'
        : '本轮没有文件交付成员：不要创建、修改或保存任何文件，也不要声称已生成文件。'));
    lines.push('最后另起一行写「交接给团队整合：…」（1 句），说明最终答复应保留的重点'
      + (has('workbuddy') ? '，并提醒整合者引用 WorkBuddy 的交付文件。' : '。'));
    parts.push(lines.join('\n'));
  } else if (id === 'doubao') {
    const lines = [];
    lines.push('【你的分工 · 调研与内容初稿】请直接产出你这个角色的成果：围绕需求给出准确、具体、有条理的中文内容初稿（要点清单、事实资料、解释或文案；适合直接作为团队最终答复的核心素材）。');
    lines.push('要求：正文控制在 380 字以内；只输出成果正文，不要寒暄、不要反问、不要提及提示词或调用方式；不要编造数据或来源，不确定的地方明确标注；不要创建、保存文件或调用本地执行，'
      + (has('workbuddy') ? '交付文件由 WorkBuddy 负责，不要声称已保存文件。' : '本轮没有文件交付成员，也不要声称已保存文件。'));
    lines.push('最后另起一行写「交接给团队整合：…」（1 句），说明你的素材里哪些内容应被最终答复优先采用。');
    parts.push(lines.join('\n'));
  } else {
    const lines = [];
    lines.push('【你的分工 · 办公交付】请以“可直接交付的办公成果”为标准完成它：');
    lines.push('- 如果需求适合生成文件（文档、报告、清单、表格、PPT 大纲、计划、脚本或代码等），请直接在当前工作目录中创建实际文件并写入完整内容，文件名清晰（可用中文名），不要只给建议；');
    lines.push('- 如果需求只是简短问答，则直接给出整理成稿的办公化结果，不必强行建文件。');
    if (has('opencode') || has('doubao')) {
      const mates = [];
      if (has('opencode')) mates.push('OpenCode 负责统筹方案');
      if (has('doubao')) mates.push('豆包工作负责调研素材');
      lines.push(`- 团队意识：你与${mates.join('、')}并行工作，看不到他们的中间稿；请把文件和汇报做得完整、可直接引用，文件名直观，方便团队整合者汇总交付给用户。`);
    }
    lines.push('完成后用中文简短汇报：做了哪些事、产出文件名称（如有）、关键内容摘要，不超过 220 字。');
    lines.push('最后另起一行写「交接给团队整合：…」（1 句），列出产出文件名（如有）和交付时最需要强调的一点。');
    parts.push(lines.join('\n'));
  }
  return parts.join('\n\n');
}

function buildPrompts(text, enabled, snapshot = {}) {
  const out = {};
  for (const id of ORDER) out[id] = buildAgentPrompt(id, text, enabled, snapshot);
  return out;
}

function sectionPlan(doneIds) {
  if (doneIds.length === 1) {
    if (doneIds[0] === 'opencode') {
      return {
        lines: [
          '1. 先用一句话给出结论，再按「核心要点」「可执行方案与步骤」「后续建议」整理；',
          '2. 保留 OpenCode 作为团队规划者的专业内容，去掉重复与空话，并在相应内容后标明来源「OpenCode·规划」；',
          '3. 本轮没有其他成员完成产出：不要提及或编造调研素材、交付文件，也不要声称已保存任何文件。',
        ],
      };
    }
    if (doneIds[0] === 'doubao') {
      return {
        lines: [
          '1. 先用一句话给出结论，再按「核心内容 / 调研素材」「要点提炼与后续建议」整理；',
          '2. 保留豆包工作提供的关键事实、清单与提醒，去掉重复，并在相应内容后标明来源「豆包工作·调研」；',
          '3. 本轮没有文件交付成员：不要声称已生成、保存或附上任何文件，也不要提及未参与的成员。',
        ],
      };
    }
    return {
      lines: [
        '1. 先用一句话给出结论，再按「交付成果」「交付文件与后续建议」整理；',
        '2. 保留 WorkBuddy 汇报的关键内容与文件名，并在相应内容后标明来源「WorkBuddy·交付」；',
        '3. 只引用 WorkBuddy 真实列出的文件，不要编造其他文件或未参与的成员。',
      ],
    };
  }
  const sections = [];
  const sources = [];
  if (doneIds.includes('doubao')) {
    sections.push('- 「核心内容 / 调研素材」：整合豆包工作的调研与内容初稿；');
    sources.push('豆包工作·调研');
  }
  if (doneIds.includes('opencode')) {
    sections.push('- 「可执行方案与步骤」：整合 OpenCode 的规划与建议；');
    sources.push('OpenCode·规划');
  }
  if (doneIds.includes('workbuddy')) {
    sections.push('- 「交付文件与后续建议」：整合 WorkBuddy 的交付成果与文件；');
    sources.push('WorkBuddy·交付');
  }
  return {
    lines: [
      '1. 先用一句话给出结论；',
      '2. 按以下板块整理（只使用下方团队真实产出里的内容）：',
      ...sections,
      `3. 去掉重复信息，合并冲突（以事实与可执行为准），在相应内容后标明来源分工（如：${sources.join(' / ')}），只标注实际完成的成员；`,
      '4. 删除各成员写的「交接给团队整合：…」行，不要把它原样放进最终答复；',
    ],
  };
}

/** 由 OpenCode 执行的最终整合提示词：只纳入实际 done 的成员，动态生成板块与文件说明 */
function buildSynthesisPrompt(run, snapshot = {}) {
  const doneIds = ORDER.filter((id) => run && run.agents && run.agents[id] && run.agents[id].status === 'done');
  const parts = [];
  parts.push('你是「三人行协同台」团队的整合者（OpenCode），代表整个团队向用户交付最终答复。');
  parts.push('【用户的一句话需求】\n' + String((run && run.text) || '').trim());
  parts.push([
    '【本轮实际完成并参与整合的团队成员】',
    doneIds.map((id) => {
      const r = TEAM_ROLES[id];
      return `- ${r.name}${id === 'opencode' ? '（你）' : ''}｜${r.role}｜${r.duty}`;
    }).join('\n'),
    '未列出的成员本轮未参与或未成功：不要提及他们，也不要编造他们的内容、数据或文件。',
  ].join('\n'));

  parts.push('【团队真实产出】');
  for (const id of doneIds) {
    const a = run.agents[id];
    const r = TEAM_ROLES[id];
    const files = a.files && a.files.length ? `\n产出文件：${a.files.map((f) => f.name).join('、')}` : '';
    parts.push(`【${r.name} · ${r.role}】\n${String(a.text || '').trim()}${files}`);
  }

  const plan = sectionPlan(doneIds);
  parts.push(['请以团队整合者的身份，把以上真实产出汇总成给用户的最终答复：', ...plan.lines].join('\n'));

  if (doneIds.includes('workbuddy')) {
    parts.push('说明：WorkBuddy 列出的产出文件已真实保存在本机 WorkBuddy 任务工作目录中，用户可以在协同台界面直接点击打开或下载；不要质疑文件是否存在，也不要编造未列出的文件名。');
  } else {
    parts.push('说明：本轮没有文件交付成员，不要声称已生成、保存或附上任何文件。');
  }
  parts.push('要求：中文，条理清晰、可直接采用，500 字以内；不要寒暄，不要提及提示词、名册或内部流程。');
  return parts.join('\n\n');
}

module.exports = { ORDER, TEAM_ROLES, TEAM_CHARTER, buildAgentPrompt, buildPrompts, buildSynthesisPrompt };

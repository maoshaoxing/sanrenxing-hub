'use strict';
/** 环境自检：检查 Node、浏览器、三个应用与数据目录（不发送任何 AI 请求） */
const fs = require('fs');
const path = require('path');
const config = require('../lib/config.cjs');

function mark(ok) { return ok ? '[可用]' : '[未找到]'; }

async function main() {
  const major = Number(String(process.versions.node).split('.')[0]);
  console.log(`\n${config.APP_NAME} v${config.VERSION} 环境检查\n`);
  console.log(`${mark(major >= 24)} Node.js ${process.versions.node}${major >= 24 ? '' : '（需要 24 或更高版本）'}`);
  const edgeOk = !!(config.edge && fs.existsSync(config.edge));
  console.log(`${mark(edgeOk)} 浏览器：${config.edge || '未找到 Microsoft Edge / Google Chrome'}`);

  const ocExe = config.opencode.exe;
  console.log(`${mark(ocExe && fs.existsSync(ocExe))} OpenCode CLI：${ocExe || '未找到'}（模型 ${config.opencode.model}）`);

  const dbExe = config.doubao.exe;
  console.log(`${mark(dbExe && fs.existsSync(dbExe))} 豆包工作：${dbExe || '未找到'}`);

  const wbExe = config.workbuddy.exe;
  console.log(`${mark(wbExe && fs.existsSync(wbExe))} WorkBuddy：${wbExe || '未找到'}（模型 ${config.workbuddy.model}）`);

  console.log(`\n数据目录：${config.dataDir}`);
  try { fs.mkdirSync(config.dataDir, { recursive: true }); fs.accessSync(config.dataDir, fs.constants.W_OK); console.log('[可用] 数据目录可写'); }
  catch (e) { console.log('[异常] 数据目录不可写：' + (e && e.message || e)); }

  console.log(`本地配置文件（可选）：${config.configFiles.join(' 或 ')}`);
  console.log(`端口：服务 ${config.server.basePort} / 豆包调试 ${config.doubao.port} / WorkBuddy 调试 ${config.workbuddy.port}`);

  // 实时连接状态（只读探测本地调试端口，不消耗额度）
  try {
    const doubao = require('../lib/doubao.cjs');
    const wbUi = require('../lib/workbuddy-ui.cjs');
    const [db, wb] = await Promise.all([doubao.status(), wbUi.status()]);
    console.log(`\n当前连接：豆包工作 ${db.ready ? '已连接' : (db.process ? '运行中但未开启调试端口' : '未运行')}；WorkBuddy ${wb.ready ? '已连接' : (wb.process ? '运行中但未开启调试端口' : '未运行')}`);
  } catch (e) {
    console.log('连接状态探测跳过：' + (e && e.message || e));
  }

  const allFound = edgeOk && ocExe && fs.existsSync(ocExe) && dbExe && fs.existsSync(dbExe) && wbExe && fs.existsSync(wbExe);
  if (allFound) {
    console.log('\n三位成员的应用路径均已找到。若某个应用显示“需重启”，请从托盘完全退出后重新派发。\n');
  } else {
    console.log('\n有应用未找到：请先安装并登录对应应用；如安装在非标准目录，可复制 config.example.json 为 config.local.json 并填写 exe 路径。\n');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

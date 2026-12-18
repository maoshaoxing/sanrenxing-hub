'use strict';
/** 创建桌面与开始菜单快捷方式；不修改系统目录，不需要管理员权限 */
const fs = require('fs');
const path = require('path');
const config = require('../lib/config.cjs');
const { installShortcuts } = require('./win-shortcuts.cjs');

function main() {
  const major = Number(String(process.versions.node).split('.')[0]);
  if (major < 24) {
    console.error(`需要 Node.js 24+，当前为 ${process.versions.node}。请升级 Node.js 或使用自带运行时的 Release 便携包。`);
    process.exit(1);
  }
  const root = config.hubDir;
  const startVbs = path.join(root, 'start.vbs');
  if (!fs.existsSync(startVbs)) throw new Error('未找到 start.vbs：' + startVbs);
  const iconFile = path.join(root, 'assets', 'app.ico');
  const icon = fs.existsSync(iconFile) ? iconFile : ((config.edge && fs.existsSync(config.edge)) ? config.edge + ',0' : '');
  installShortcuts({ root, startVbs, icon });

  console.log(`\n${config.APP_NAME} v${config.VERSION} 安装完成`);
  console.log('  - 已在桌面创建快捷方式：三人行协同台');
  console.log('  - 已在开始菜单创建快捷方式：三人行协同台');
  console.log(`  - 程序目录：${root}`);
  console.log(`  - 运行环境：Node ${process.versions.node}`);
  console.log(`  - 浏览器：${config.edge || '未找到 Edge / Chrome（将回退到系统默认浏览器）'}`);
  console.log('  - 数据目录：' + config.dataDir);
  console.log('\n使用前请确认本机至少安装并登录以下应用之一（三个都装体验完整）：OpenCode 桌面版、豆包工作、WorkBuddy。');
  console.log('双击桌面「三人行协同台」即可开工；停止后台服务请双击 stop.cmd。');
  console.log('运行诊断：npm run doctor（或 node scripts/doctor.cjs）\n');
}

try { main(); } catch (e) { console.error('安装失败：' + (e && e.message || e)); process.exit(1); }

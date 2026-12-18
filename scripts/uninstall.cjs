'use strict';
/** 移除桌面与开始菜单快捷方式；保留程序文件与本地数据 */
const path = require('path');
const config = require('../lib/config.cjs');
const { uninstallShortcuts } = require('./win-shortcuts.cjs');

try {
  uninstallShortcuts();
  console.log('\n已移除桌面与开始菜单快捷方式（三人行协同台）。');
  console.log('程序文件仍保留在：' + config.hubDir);
  console.log('本地运行数据保留在：' + config.dataDir);
  console.log('如需彻底清理，可在关闭协同台后手动删除上述两个目录。\n');
} catch (e) {
  console.error('卸载失败：' + (e && e.message || e));
  process.exit(1);
}

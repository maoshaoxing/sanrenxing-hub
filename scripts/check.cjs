'use strict';
/**
 * 自检 1：JS 语法、JSON、入口文件齐全、Windows 脚本编码与换行
 * 运行：npm run check（或 node scripts/check.cjs）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const SKIP = new Set(['.git', 'node_modules', 'data', 'dist', 'release', 'runtime']);
const failures = [];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(root);
const jsFiles = files.filter((f) => /\.(cjs|js|mjs)$/i.test(f));
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) {
    failures.push(path.relative(root, f) + ': ' + (r.stderr || r.stdout || '').trim());
  }
}

for (const name of ['package.json', 'config.example.json']) {
  const f = path.join(root, name);
  if (!fs.existsSync(f)) { failures.push(name + ': 缺少文件'); continue; }
  try { JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { failures.push(name + ': JSON 解析失败 ' + e.message); }
}

const required = [
  'index.html', 'app.js', 'style.css', 'server.cjs', 'launcher.cjs', 'stop.cjs',
  'start.vbs', 'stop.cmd', 'install.cmd', 'uninstall.cmd',
  'README.md', 'LICENSE', 'docs/screenshot.png', 'docs/index.html', '.github/workflows/release.yml',
  'assets/app.ico', 'scripts/build-installer.cjs', 'installer/ChineseSimplified.isl',
];
for (const name of required) {
  if (!fs.existsSync(path.join(root, name))) failures.push(name + ': 缺少文件');
}

// Windows 脚本：.vbs 必须是纯 ASCII（WSH 对无 BOM 的 UTF-8 中文路径可能解析异常）；.cmd/.vbs 使用 CRLF
for (const f of files) {
  const rel = path.relative(root, f);
  const ext = path.extname(f).toLowerCase();
  if (ext !== '.vbs' && ext !== '.cmd') continue;
  const buf = fs.readFileSync(f);
  if (ext === '.vbs') {
    const bad = buf.findIndex((b) => b > 0x7f);
    if (bad >= 0) failures.push(rel + ': .vbs 含非 ASCII 字节（偏移 ' + bad + '），WSH 可能无法解析');
  }
  if (buf.length && !buf.includes(Buffer.from('\r\n'))) failures.push(rel + ': 应使用 CRLF 换行');
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a && (i === 0 || buf[i - 1] !== 0x0d)) { failures.push(rel + ': 存在单独的 LF 换行'); break; }
  }
}

if (failures.length) {
  console.error('检查失败：\n' + failures.map((x) => '  - ' + x).join('\n'));
  process.exit(1);
}
console.log(`检查通过：${jsFiles.length} 个 JS 文件语法正常，JSON、入口文件与 Windows 脚本格式正确。`);

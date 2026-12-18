'use strict';
/** 打包 Windows 便携版：dist/sanrenxing-hub-v<version>-win64.zip（内含 runtime/node.exe，解压即用） */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const folderName = `sanrenxing-hub-v${version}-win64`;
const distDir = path.join(root, 'dist');
const staging = path.join(distDir, folderName);
const zipPath = path.join(distDir, folderName + '.zip');

function copy(rel) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error('缺少文件：' + rel);
  const dst = path.join(staging, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function main() {
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  const files = [
    'package.json', 'README.md', 'LICENSE', 'config.example.json',
    'index.html', 'style.css', 'app.js', 'server.cjs', 'launcher.cjs', 'stop.cjs',
    'start.vbs', 'stop.cmd', 'install.cmd', 'uninstall.cmd',
  ];
  for (const f of files) copy(f);
  for (const d of ['lib', 'scripts', 'docs']) {
    if (fs.existsSync(path.join(root, d))) copy(d);
  }

  // 复制当前 Node 运行时（仅 node.exe 即可运行本项目，零第三方依赖）
  if (!/^node(\.exe)?$/i.test(path.basename(process.execPath))) throw new Error('请使用 node.exe 运行打包脚本');
  const runtimeDir = path.join(staging, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'));

  const quick = [
    `三人行协同台 v${version}（Windows 便携版）`,
    '',
    '1. 把整个文件夹解压到任意目录（不要在压缩包里直接运行）。',
    '2. 双击 install.cmd 创建桌面与开始菜单快捷方式；也可以直接双击 start.vbs 启动。',
    '3. 首次使用前，请确保本机已安装并登录：OpenCode 桌面版、豆包工作、WorkBuddy，以及 Microsoft Edge。',
    '4. 停止后台服务：双击 stop.cmd；移除快捷方式：双击 uninstall.cmd。',
    '5. 详细说明、费用说明与常见问题见 README.md；界面预览见 docs\\screenshot.png。',
    '',
    '费用提醒：豆包工作每次派发都会真实调用并消耗少量 AI 额度；取消勾选即不调用。',
    'WorkBuddy 正式任务默认切到免费模型 hy4flash-free；冷启动种子消息可能按默认模型计费。',
    'OpenCode 使用免费模型，费用 $0。',
    '',
    '本便携版已自带 Node.js 运行时（runtime\\node.exe），无需另外安装 Node.js。',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(staging, '快速开始.txt'), '\uFEFF' + quick.replace(/\r?\n/g, '\r\n'), 'utf8');

  fs.rmSync(zipPath, { force: true });
  const r = spawnSync('tar.exe', ['-a', '-c', '-f', zipPath, '-C', distDir, folderName], { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) {
    throw new Error('压缩失败（需要 Windows 自带的 tar.exe）：' + (r.error ? r.error.message : (r.stderr || r.stdout || ('exit ' + r.status))));
  }
  const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
  console.log(`打包完成：${zipPath}（${mb} MB）`);
}

try { main(); } catch (e) { console.error('打包失败：' + (e && e.message || e)); process.exit(1); }

'use strict';
/**
 * 打包 Windows 便携版：dist/sanrenxing-hub-v<version>-win64.zip（内含 runtime/node.exe，解压即用）。
 * 使用纯 Node.js 生成标准 ZIP（UTF-8 文件名），不依赖系统 tar / PowerShell，方便在 CI 与任意 Windows 机器上复现。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version || '1.2.0';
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

// ---------- 极简 ZIP 写入器（deflate + CRC32，UTF-8 文件名） ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(d) {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1F);
  const date = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date };
}

function collectEntries(dir, rel) {
  const entries = [];
  const names = fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en'));
  for (const name of names) {
    const abs = path.join(dir, name);
    const entryRel = rel ? `${rel}/${name}` : name;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      entries.push({ abs, name: entryRel + '/', dir: true, mtime: st.mtime });
      entries.push(...collectEntries(abs, entryRel));
    } else if (st.isFile()) {
      entries.push({ abs, name: entryRel, dir: false, mtime: st.mtime });
    }
  }
  return entries;
}

function writeZip(srcDir, topFolder, outFile) {
  const entries = [{ abs: srcDir, name: topFolder + '/', dir: true, mtime: new Date() }, ...collectEntries(srcDir, topFolder)];
  const chunks = [];
  const central = [];
  let offset = 0;
  const UTF8_FLAG = 0x0800;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const { time, date } = dosDateTime(e.mtime || new Date());
    let method = 0;
    let raw = Buffer.alloc(0);
    let data = raw;
    if (!e.dir) {
      raw = fs.readFileSync(e.abs);
      const deflated = zlib.deflateRawSync(raw, { level: 9 });
      if (deflated.length < raw.length) { method = 8; data = deflated; } else { data = raw; }
    }
    const crc = e.dir ? 0 : crc32(raw);
    if (offset > 0xFFFFFFFF || data.length > 0xFFFFFFFF || raw.length > 0xFFFFFFFF) throw new Error('内容超过 ZIP 32 位限制：' + e.name);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(UTF8_FLAG, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(e.dir ? 0x10 : 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.rmSync(outFile, { force: true });
  fs.writeFileSync(outFile, Buffer.concat([...chunks, centralBuf, eocd]));
  return entries.length;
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
  for (const d of ['lib', 'scripts', 'docs', 'assets']) {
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
    '3. 使用前请确认本机至少安装并登录以下应用之一（三个都装体验完整）：OpenCode 桌面版、豆包工作、WorkBuddy；推荐同时安装 Microsoft Edge。',
    '4. 停止后台服务：双击 stop.cmd；移除快捷方式：双击 uninstall.cmd。',
    '5. 详细说明、费用说明与常见问题见 README.md；界面预览见 docs\\screenshot.png。',
    '',
    '费用提醒：豆包工作每次派发都会真实调用并消耗少量 AI 额度；取消勾选即不调用。',
    'WorkBuddy 默认切到免费模型 hy4flash-free（不扣积分）；冷启动种子消息可能按当时的默认模型计费。',
    'OpenCode 默认使用免费模型，实测费用 $0；自定义非免费模型可能计费。',
    '模型设置：界面顶栏「模型设置」可为三位成员分别选择大模型，每个选项都会标注免费 / 消耗额度 / 扣积分 / 可能计费；详见 README.md。',
    '',
    '本便携版已自带 Node.js 运行时（runtime\\node.exe），无需另外安装 Node.js。',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(staging, '快速开始.txt'), '\uFEFF' + quick.replace(/\r?\n/g, '\r\n'), 'utf8');

  const count = writeZip(staging, folderName, zipPath);
  const mb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
  console.log(`打包完成：${zipPath}（${mb} MB，${count} 个条目）`);
}

try { main(); } catch (e) { console.error('打包失败：' + (e && e.message || e)); process.exit(1); }

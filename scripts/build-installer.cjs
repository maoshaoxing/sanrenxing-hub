'use strict';
/**
 * 构建 Windows 一键安装包：dist/sanrenxing-hub-v<version>-win64-setup.exe
 * 依赖：
 *   - 先由 scripts/pack.cjs 生成 dist/sanrenxing-hub-v<version>-win64/（内置 runtime\node.exe）
 *   - 本机或 CI 安装 Inno Setup 6.7+（ISCC.exe；可用环境变量 ISCC_EXE 指定路径）
 * 默认按当前用户安装到 %LOCALAPPDATA%\Programs\SanRenXingHub，无需管理员权限。
 * 运行：npm run installer（或 node scripts/build-installer.cjs [--skip-pack]）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) throw new Error('package.json 缺少 version 字段（版本号唯一来源）');
const distDir = path.join(root, 'dist');
const stagingDir = path.join(distDir, `sanrenxing-hub-v${version}-win64`);
const installerBuildDir = path.join(distDir, 'installer');
const translationFile = path.join(root, 'installer', 'ChineseSimplified.isl');
const iconFile = path.join(root, 'assets', 'app.ico');
const outputName = `sanrenxing-hub-v${version}-win64-setup`;
const outputExe = path.join(distDir, outputName + '.exe');

function toInnoPath(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

function findIscc() {
  const local = process.env.LOCALAPPDATA || '';
  const cands = [
    process.env.ISCC_EXE,
    local && path.join(local, 'Programs', 'Inno Setup 6', 'ISCC.exe'),
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
    local && path.join(local, 'Programs', 'Inno Setup 7', 'ISCC.exe'),
    'C:\\Program Files (x86)\\Inno Setup 7\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 7\\ISCC.exe',
  ].filter(Boolean);
  for (const c of cands) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

function runPack() {
  console.log('→ 先生成便携版目录与 ZIP…');
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'pack.cjs')], { cwd: root, stdio: 'inherit', windowsHide: true, timeout: 180000 });
  if (r.status !== 0) throw new Error('pack.cjs 执行失败（退出码 ' + r.status + '）');
}

function writeIss() {
  const appId = '{{B7E4C2D1-6F3A-4D2B-9C1E-5A8F0D3B7C21}';
  const iss = `; 由 scripts/build-installer.cjs 自动生成，请勿手动修改
#define MyAppName "三人行协同台"
#define MyAppVersion "${version}"
#define MyAppPublisher "maoshaoxing"
#define MyAppURL "https://github.com/maoshaoxing/sanrenxing-hub"
#define MyAppExeName "start.vbs"

[Setup]
AppId=${appId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases/latest
VersionInfoVersion={#MyAppVersion}.0
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription=三人行协同台 Windows 一键安装包
VersionInfoProductName={#MyAppName}
VersionInfoProductVersion={#MyAppVersion}
DefaultDirName={localappdata}\\Programs\\SanRenXingHub
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=${toInnoPath(distDir)}
OutputBaseFilename=${outputName}
SetupIconFile=${toInnoPath(iconFile)}
UninstallDisplayIcon={app}\\assets\\app.ico
UninstallDisplayName={#MyAppName}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
AllowNoIcons=yes

[Languages]
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce

[Files]
Source: "${toInnoPath(stagingDir)}/*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\\{#MyAppName}"; Filename: "{sys}\\wscript.exe"; Parameters: """{app}\\start.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\\assets\\app.ico"; Comment: "一句话，三位 AI 并行开工"
Name: "{autodesktop}\\{#MyAppName}"; Filename: "{sys}\\wscript.exe"; Parameters: """{app}\\start.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\\assets\\app.ico"; Comment: "一句话，三位 AI 并行开工"; Tasks: desktopicon

[Run]
Filename: "{sys}\\wscript.exe"; Parameters: """{app}\\start.vbs"""; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent
`;
  fs.mkdirSync(installerBuildDir, { recursive: true });
  fs.copyFileSync(translationFile, path.join(installerBuildDir, 'ChineseSimplified.isl'));
  const issPath = path.join(installerBuildDir, 'sanrenxing-hub.iss');
  // Inno Setup 读取带 BOM 的 UTF-8 脚本最稳妥（兼容中文文件名与文案）
  fs.writeFileSync(issPath, '\uFEFF' + iss, 'utf8');
  return issPath;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
}

function main() {
  const skipPack = process.argv.includes('--skip-pack');
  if (!fs.existsSync(iconFile)) throw new Error('缺少图标文件：' + iconFile);
  if (!fs.existsSync(translationFile)) throw new Error('缺少安装器中文翻译：' + translationFile);
  if (!skipPack) runPack();
  if (!fs.existsSync(stagingDir)) throw new Error('缺少便携版目录：' + stagingDir + '（请先运行 npm run pack）');
  const iscc = findIscc();
  if (!iscc) {
    throw new Error('未找到 Inno Setup 编译器 ISCC.exe。\n'
      + '  可执行：winget install JRSoftware.InnoSetup --exact --accept-package-agreements --accept-source-agreements\n'
      + '  或从 https://jrsoftware.org/isdl.php 安装后重试；也可设置环境变量 ISCC_EXE 指向 ISCC.exe。');
  }
  console.log('→ 生成 Inno Setup 脚本…');
  const issPath = writeIss();
  console.log('→ 编译一键安装包（' + iscc + '）…');
  fs.rmSync(outputExe, { force: true });
  const r = spawnSync(iscc, [issPath], { cwd: installerBuildDir, stdio: 'inherit', windowsHide: true, timeout: 600000 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error('ISCC 编译失败（退出码 ' + r.status + '）');
  if (!fs.existsSync(outputExe)) throw new Error('未生成安装包：' + outputExe);
  const st = fs.statSync(outputExe);
  const mb = (st.size / 1024 / 1024).toFixed(1);
  console.log(`\n一键安装包已生成：${outputExe}`);
  console.log(`  大小：${mb} MB（${st.size} 字节）`);
  console.log(`  SHA256：${sha256(outputExe)}`);
}

try { main(); } catch (e) { console.error('\n安装包构建失败：' + (e && e.message || e)); process.exit(1); }

'use strict';
/**
 * 用 Windows 自带的 PowerShell + WScript.Shell 创建/删除快捷方式。
 * 不写临时脚本文件：脚本以 UTF-16LE Base64（-EncodedCommand）传入，彻底避免中文路径与编码问题。
 */
const { spawnSync } = require('child_process');

function psQuote(s) {
  return "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
}

function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 20000 }
  );
  if (r.error) throw r.error;
  const stdout = (r.stdout || Buffer.alloc(0)).toString('utf8').trim();
  const stderr = new TextDecoder('gbk').decode(r.stderr || Buffer.alloc(0)).trim();
  return { status: r.status, stdout, stderr };
}

function installShortcuts({ root, startVbs, icon }) {
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  $ws = New-Object -ComObject WScript.Shell
  $root = ${psQuote(root)}
  $startVbs = ${psQuote(startVbs)}
  $icon = ${psQuote(icon || '')}
  $wscript = Join-Path $env:SystemRoot 'System32\\wscript.exe'
  $dirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
  foreach ($d in $dirs) {
    if ($d -and (Test-Path -LiteralPath $d)) {
      $sc = $ws.CreateShortcut((Join-Path $d '三人行协同台.lnk'))
      $sc.TargetPath = $wscript
      $sc.Arguments = [char]34 + $startVbs + [char]34
      $sc.WorkingDirectory = $root
      $sc.Description = '三人行协同台 - 一句话，三位 AI 并行开工'
      if ($icon) { $sc.IconLocation = $icon }
      $sc.WindowStyle = 1
      $sc.Save()
    }
  }
  Write-Output 'OK'
} catch {
  Write-Output ('ERR ' + $_.Exception.Message)
  exit 1
}
`;
  const r = runPowerShell(script);
  if (r.status !== 0 || !/^OK$/m.test(r.stdout)) {
    throw new Error('创建快捷方式失败：' + (r.stdout || r.stderr || ('PowerShell exit ' + r.status)).trim());
  }
  return r;
}

function uninstallShortcuts() {
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  $dirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
  foreach ($d in $dirs) {
    if ($d) {
      $p = Join-Path $d '三人行协同台.lnk'
      if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
    }
  }
  Write-Output 'OK'
} catch {
  Write-Output ('ERR ' + $_.Exception.Message)
  exit 1
}
`;
  const r = runPowerShell(script);
  if (r.status !== 0 || !/^OK$/m.test(r.stdout)) {
    throw new Error('移除快捷方式失败：' + (r.stdout || r.stderr || ('PowerShell exit ' + r.status)).trim());
  }
  return r;
}

module.exports = { installShortcuts, uninstallShortcuts };

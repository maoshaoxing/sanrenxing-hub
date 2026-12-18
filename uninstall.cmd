@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_EXE=node"
if exist "runtime\node.exe" set "NODE_EXE=runtime\node.exe"
"%NODE_EXE%" --version >nul 2>nul
if errorlevel 1 (
  echo [三人行协同台] 未找到 Node.js 24+。
  echo 请安装 Node.js 24 或更高版本（https://nodejs.org/），或使用自带运行时的 Release 便携版。
  echo.
  pause
  exit /b 1
)
"%NODE_EXE%" "scripts\uninstall.cjs"
echo.
pause

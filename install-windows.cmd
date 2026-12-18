@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
where.exe node.exe >nul 2>&1
if errorlevel 1 goto no_node
node.exe "%~dp0install.js"
if errorlevel 1 goto failed
pause
exit /b 0

:no_node
echo Please install Node.js 22 or later, then run this installer again.
echo https://nodejs.org/zh-cn/download
pause
exit /b 1

:failed
echo.
echo Installation failed. See the message above and README.md.
pause
exit /b 1

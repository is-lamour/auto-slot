@echo off
rem One-click mobile test: Docker backend + migrations + seed + Cloudflare tunnel with QR code.
rem Double-click in Explorer or run .\run-mobile-test.cmd in a terminal. Logic lives in run-mobile-test.ps1.
setlocal
set "PATH=C:\node-v24.16.0-win-x64;%PATH%"
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-mobile-test.ps1"
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

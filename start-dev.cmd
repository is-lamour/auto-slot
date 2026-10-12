@echo off
rem Local dev for PC + phone over Wi-Fi (LAN): DB in Docker, backend (uvicorn --reload) and Vite on 0.0.0.0.
rem Double-click in Explorer or run .\start-dev.cmd in a terminal. Logic lives in start-dev.ps1.
rem Options are passed through: start-dev.cmd -Seed   |   start-dev.cmd -DryRun   |   start-dev.cmd -LanIp 192.168.1.50
setlocal
set "PATH=C:\node-v24.16.0-win-x64;%PATH%"
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-dev.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%

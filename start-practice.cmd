@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto missingnode
where npm >nul 2>nul
if errorlevel 1 goto missingnode
if exist node_modules\vite\bin\vite.js goto build
call npm ci --no-audit --no-fund
if errorlevel 1 goto failed
:build
call npm run build:practice
if errorlevel 1 goto failed
node scripts\serve_practice.mjs --open
if errorlevel 1 goto failed
exit /b 0
:missingnode
echo Please install Node.js LTS, then run this file again.
pause
exit /b 1
:failed
echo Practice failed to start. See the error above.
pause
exit /b 1

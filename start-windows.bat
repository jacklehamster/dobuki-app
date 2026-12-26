@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js first: https://nodejs.org & start https://nodejs.org & pause & exit /b 1)
node dobuki.js || pause

@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required: https://nodejs.org/
  pause
  exit /b 1
)
node "%~dp0scripts\install-local.mjs" %*
set "code=%errorlevel%"
if not defined AGY_PET_SQUAD_NO_PAUSE pause
exit /b %code%

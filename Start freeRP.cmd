@echo off
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24.2 or later from https://nodejs.org/ and start again.
) else (
  node.exe "%~dp0launcher.mjs" --browser
)
pause

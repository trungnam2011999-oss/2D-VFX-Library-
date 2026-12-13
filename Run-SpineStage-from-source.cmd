@echo off
rem Runs SpineStage Studio straight from this folder (the latest source), without an installer.
rem Close the installed SpineStage Studio first: both use the same settings and library.
cd /d "%~dp0"
echo Building the interface from source...
call npm run build >nul 2>&1
if errorlevel 1 (
  echo Build failed. Run "npm run build" in this folder to see why.
  pause
  exit /b 1
)
echo Starting SpineStage Studio (source)...
call npx --no-install electron .

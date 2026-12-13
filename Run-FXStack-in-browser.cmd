@echo off
rem Runs FXStack in Chrome or Edge from this folder (the latest source). Close the window to stop it.
rem In the browser, the Library tab asks once for the library folder (pick D:\SPINE\Library).
rem Spine import, Explorer and other desktop-only parts need the desktop app (Run-SpineStage-from-source.cmd).
cd /d "%~dp0"
echo Building FXStack...
call npm run build >nul 2>&1
if errorlevel 1 (
  echo Build failed. Run "npm run build" in this folder to see why.
  pause
  exit /b 1
)
echo Opening http://localhost:4173 ... (keep this window open while testing)
start "" "http://localhost:4173/?tab=library"
call npx --no-install vite preview --port 4173 --strictPort
if errorlevel 1 (
  echo Port 4173 is busy: FXStack may already be running. Open http://localhost:4173 in the browser.
  pause
)

@echo off
setlocal
echo ============================================
echo  SpineStage Studio - Windows 1-Folder Build
echo ============================================
echo.

call npm install
if %errorlevel% neq 0 exit /b %errorlevel%

call npm run build
if %errorlevel% neq 0 exit /b %errorlevel%

call npx --yes electron-builder --win dir --x64
if %errorlevel% neq 0 exit /b %errorlevel%

echo.
echo Done! Output folder is located at: release\win-unpacked\SpineStage Studio.exe
pause

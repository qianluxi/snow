@echo off
setlocal
pushd "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Please install Node.js 20.19+/22.12+ and retry.
  echo See README.md.
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR (
  echo Failed to detect Node.js version.
  pause
  exit /b 1
)
if %NODE_MAJOR% LSS 20 (
  echo Node.js 20.19+/22.12+ is required. Found major version %NODE_MAJOR%.
  pause
  exit /b 1
)

node "scripts\launch.mjs"
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Game failed to start. See the message above.
  pause
)
popd
endlocal & exit /b %EXIT_CODE%

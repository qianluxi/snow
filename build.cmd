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

node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>=23||(v[0]===22&&v[1]>=12)||(v[0]===20&&v[1]>=19)?0:1)"
if errorlevel 1 (
  echo Node.js 20.19+/22.12+ is required. See README.md.
  pause
  exit /b 1
)

if not exist "node_modules\typescript\bin\tsc" (
  echo Dependencies missing. Run: npm install
  pause
  exit /b 1
)
if not exist "node_modules\vite\bin\vite.js" (
  echo Dependencies missing. Run: npm install
  pause
  exit /b 1
)

node "node_modules\typescript\bin\tsc" --noEmit
if errorlevel 1 (
  echo Type check failed.
  pause
  exit /b 1
)

node "node_modules\vite\bin\vite.js" build
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)

echo Build succeeded. dist is ready.
popd
endlocal
exit /b 0

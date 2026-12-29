@echo off
setlocal
pushd "%~dp0" || exit /b 1
node tools\local-web.mjs start
set "smarkExit=%errorlevel%"
if "%smarkExit%"=="0" for /f %%P in ('node -p "Number(require('./profile/runtime/backend-pid.json').port)"') do start "" "http://127.0.0.1:%%P"
if not "%smarkExit%"=="0" pause
popd
exit /b %smarkExit%

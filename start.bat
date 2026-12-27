@echo off
setlocal
pushd "%~dp0" || exit /b 1
node tools\local-web.mjs start
set "semanoteExit=%errorlevel%"
if "%semanoteExit%"=="0" for /f %%P in ('node -p "Number(require('./profile/runtime/backend-pid.json').port)"') do start "" "http://127.0.0.1:%%P"
if not "%semanoteExit%"=="0" pause
popd
exit /b %semanoteExit%

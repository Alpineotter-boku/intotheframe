@echo off
chcp 65001 >nul
title Into the Frame - 정합 서버
rem Double-click to start the local alignment server (http://localhost:8765). Close this window to stop it.
cd /d "%~dp0"

set "PY=%USERPROFILE%\anaconda3\envs\itf\python.exe"
if not exist "%PY%" set "PY=%USERPROFILE%\miniconda3\envs\itf\python.exe"
if not exist "%PY%" (
  echo [오류] 정합 서버용 파이썬^(conda 환경 itf^)을 찾지 못했습니다.
  echo        %USERPROFILE%\anaconda3\envs\itf 를 확인해 주세요.
  pause
  exit /b 1
)

netstat -ano | findstr /r /c:"127.0.0.1:8765 .*LISTENING" >nul
if not errorlevel 1 (
  echo 정합 서버가 이미 켜져 있습니다 ^(localhost:8765^). 이 창은 닫아도 됩니다.
  pause
  exit /b 0
)

echo 정합 서버를 켜는 중입니다... ^(처음 몇 초는 모델을 불러옵니다^)
echo 이 창을 닫으면 서버가 꺼집니다. 체험하는 동안 열어 두세요.
echo.
rem other computers reach this server through a tunnel (its own minimized window; skipped without cloudflared)
if exist "locator\bin\cloudflared.exe" start "Into the Frame - 정합 터널" /min "%PY%" -u locator\tunnel.py
"%PY%" -u locator\server.py
echo.
echo 정합 서버가 멈췄습니다. 위의 메시지를 확인해 주세요.
pause

@echo off
chcp 65001 >nul
title Into the Frame - 오프라인 데모
rem Starts everything on this laptop, no internet needed: the alignment server (its own window) and the page at
rem http://localhost:8096 (this window), then opens the browser. Close both windows to stop.
cd /d "%~dp0"
if not exist "scenes\places.json" (
  echo [안내] 장면 파일이 아직 없습니다. 인터넷이 될 때 "오프라인_준비.bat"을 먼저 실행해 주세요.
  pause
  exit /b 1
)
set "PY=%USERPROFILE%\anaconda3\envs\itf\python.exe"
if not exist "%PY%" set "PY=%USERPROFILE%\miniconda3\envs\itf\python.exe"
if not exist "%PY%" set "PY=py"

start "Into the Frame - 정합 서버" "%~dp0정합서버_켜기.bat"

netstat -ano | findstr /r /c:":8096 .*LISTENING" >nul
if not errorlevel 1 (
  echo 페이지 서버가 이미 켜져 있습니다. 브라우저를 엽니다.
  start "" "http://localhost:8096/"
  exit /b 0
)
start "Into the Frame - 페이지 서버" /min "%PY%" -m http.server 8096 --bind 127.0.0.1
timeout /t 2 /nobreak >nul
start "" "http://localhost:8096/"
echo 데모를 켰습니다: http://localhost:8096/
echo 끌 때는 "정합 서버"와 "페이지 서버" 창을 닫아 주세요. 이 창은 닫아도 됩니다.
timeout /t 5 >nul

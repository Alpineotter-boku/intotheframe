@echo off
chcp 65001 >nul
title Into the Frame - 오프라인 준비
rem Copies every place (list + scene files) into scenes\ so the demo runs without the internet. Run it with internet,
rem again whenever a place is added or changed (only what changed is fetched).
cd /d "%~dp0"
set "PY=%USERPROFILE%\anaconda3\envs\itf\python.exe"
if not exist "%PY%" set "PY=%USERPROFILE%\miniconda3\envs\itf\python.exe"
if not exist "%PY%" set "PY=py"
"%PY%" -u locator\offline.py
echo.
pause

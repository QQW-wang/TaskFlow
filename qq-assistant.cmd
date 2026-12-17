@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -STA -File ".\desktop\qq.ps1"
if errorlevel 1 pause

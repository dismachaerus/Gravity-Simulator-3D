@echo off
setlocal
start "Gravity Simulator Test Server" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve-test-drive.ps1"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8765/wasm/test-drive.html"

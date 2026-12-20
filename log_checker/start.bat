@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [Loi] Khong tim thay Node.js. Ban co the mo truc tiep file public\index.html bang trinh duyet.
    pause
    exit /b 1
)

if "%~1"=="" (
    node server.js --open
) else (
    node server.js --open "%~1"
)

@echo off
rem Stop the Review Assistant server (kill the process listening on port 8000)
set "FOUND="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :8000 ^| findstr LISTENING') do (
    taskkill /F /PID %%a >nul 2>&1
    set "FOUND=1"
)

if defined FOUND (
    echo [OK] Review Assistant server stopped.
) else (
    echo [INFO] No server running on port 8000.
)
pause
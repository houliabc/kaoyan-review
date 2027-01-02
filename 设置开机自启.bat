@echo off
rem Enable autostart: copy the silent-start script into the Windows Startup folder
set "SRC=%~dp0start-silent.vbs"
set "DST=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ReviewAssistant.vbs"

if not exist "%SRC%" (
    echo [FAILED] Source not found: %SRC%
    goto end
)

copy /y "%SRC%" "%DST%" >nul
if %errorlevel%==0 (
    echo [OK] Autostart enabled.
    echo       Target: %DST%
    echo       To disable: delete the file in the Startup folder.
) else (
    echo [FAILED] Cannot write to Startup folder.
)

:end
pause
@echo off
:: Auto-elevate to Administrator if not already
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges...
    powershell -Command "Start-Process cmd -ArgumentList '/c %~f0' -Verb RunAs"
    exit /b
)

echo ============================================
echo  Hosting Tools - Windows Defender Exclusion
echo ============================================
echo.

set EXE_PATH=%~dp0hosting-tools.exe

if not exist "%EXE_PATH%" (
    echo  [WARNING] hosting-tools.exe not found in current directory.
    echo  Expected: %EXE_PATH%
    echo.
    echo  Please rebuild first, or run this script from the correct folder.
    pause
    exit /b 1
)

echo  Adding Defender exclusion for:
echo    %EXE_PATH%
echo.

powershell -Command "Add-MpPreference -ExclusionPath '%EXE_PATH%'" 2>nul
if %errorlevel% equ 0 (
    echo  [DONE] Exclusion added successfully.
    echo.
    echo  Windows Defender will no longer scan or quarantine this file.
) else (
    echo  [ERROR] Failed to add exclusion.
    echo  Make sure Windows Defender is active and you are running as Administrator.
)

echo.
pause

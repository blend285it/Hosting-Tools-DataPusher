@echo off
echo ============================================
echo  Hosting Tools - Dependency Check
echo ============================================
echo.

set MISSING=0

:: --- Check 1: VC++ Redistributable (2015-2022) ---
echo  [1/2] Checking Visual C++ Redistributable...

:: Check registry for VC++ 2015-2022 x64
reg query "HKLM\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\X64" /v Installed >nul 2>&1
if %errorlevel% equ 0 (
    echo         [OK] VC++ Redistributable 2015-2022 (x64) is installed.
) else (
    :: Also check the merged 2015-2022 package signature via file existence
    if exist "C:\Windows\System32\vcruntime140.dll" (
        echo         [OK] vcruntime140.dll found.
    ) else (
        echo         [MISSING] VC++ Redistributable 2015-2022 (x64) is NOT installed.
        echo.
        echo           hosting-tools.exe may fail to start with errors like:
        echo           "The side-by-side configuration is incorrect"
        echo           or "vcruntime140.dll not found"
        echo.
        echo           Download and install from:
        echo           https://aka.ms/vs/17/release/vc_redist.x64.exe
        set MISSING=1
    )
)

echo.

:: --- Check 2: Firewall rule for port 4548 ---
echo  [2/2] Checking Windows Firewall rule for port 4548...

netsh advfirewall firewall show name="Hosting Tools Port 4548" >nul 2>&1
if %errorlevel% equ 0 (
    echo         [OK] Firewall rule "Hosting Tools Port 4548" exists.
) else (
    echo         [MISSING] No firewall rule for port 4548.
    echo.
    echo           Other machines on the network will NOT be able to connect.
    echo           Run setup-firewall.bat as Administrator to open the port.
    set MISSING=1
)

echo.
echo ============================================
if %MISSING% equ 0 (
    echo  All checks passed. Ready to run hosting-tools.exe.
) else (
    echo  Some checks failed. Please resolve the issues above.
)
echo ============================================
echo.
pause

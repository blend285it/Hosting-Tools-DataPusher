@echo off
:: Auto-elevate to Administrator if not already
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges...
    powershell -Command "Start-Process cmd -ArgumentList '/c %~f0' -Verb RunAs"
    exit /b
)

echo ============================================
echo  Hosting Tools - Windows Firewall Setup
echo ============================================
echo.

set PORT=4548
set RULE_NAME=Hosting Tools Port %PORT%

:: --- 1. Add Firewall Rule ---
echo [1/3] Checking firewall rule...
netsh advfirewall firewall show name="%RULE_NAME%" >nul 2>&1
if %errorlevel% equ 0 (
    echo        [OK] Firewall rule "%RULE_NAME%" already exists.
) else (
    echo        Adding inbound firewall rule for port %PORT%...
    netsh advfirewall firewall add rule name="%RULE_NAME%" dir=in action=allow protocol=TCP localport="%PORT%" profile=any description="Allow Hosting Tools web interface"
    if %errorlevel% equ 0 (
        echo        [DONE] Port %PORT% opened.
    ) else (
        echo        [ERROR] Failed to add firewall rule.
    )
)
echo.

:: --- 2. Check Network Profile ---
echo [2/3] Checking network profile...
powershell -NoProfile -Command ^
    "$profiles = Get-NetConnectionProfile; " ^
    "foreach ($p in $profiles) { " ^
        "Write-Host ('        Interface: ' + $p.InterfaceAlias + '  Profile: ' + $p.NetworkCategory); " ^
        "if ($p.NetworkCategory -eq 'Public') { " ^
            "Write-Host '        [WARN] Public profile blocks inbound connections by default.'; " ^
            "Write-Host '        Changing to Private...'; " ^
            "Set-NetConnectionProfile -InterfaceIndex $p.InterfaceIndex -NetworkCategory Private; " ^
            "Write-Host '        [DONE] Changed to Private.'; " ^
        "} " ^
    "}"
echo.

:: --- 3. Check if port is in use ---
echo [3/3] Checking if port %PORT% is in use...
netstat -an | findstr ":%PORT%" | findstr "LISTENING" >nul 2>&1
if %errorlevel% equ 0 (
    echo        [OK] Port %PORT% is listening.
) else (
    echo        [WARN] Nothing is listening on port %PORT% yet.
    echo        Start hosting-tools.exe first, then test from another PC.
)
echo.
echo ============================================
echo  All done! Now start hosting-tools.exe
echo  Then access from another PC at:
echo    http://<this-PC's-IP>:%PORT%
echo ============================================
echo.
pause

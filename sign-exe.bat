@echo off
:: Auto-elevate to Administrator if not already
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges...
    powershell -Command "Start-Process cmd -ArgumentList '/c %~f0' -Verb RunAs"
    exit /b
)

echo ============================================
echo  Hosting Tools - Code Signing
echo ============================================
echo.

set EXE_PATH=%~dp0hosting-tools.exe

if not exist "%EXE_PATH%" (
    echo  [ERROR] hosting-tools.exe not found.
    echo  Expected: %EXE_PATH%
    echo  Build the exe first, then run this script.
    pause
    exit /b 1
)

:: --- Find signtool.exe from Windows SDK ---
set SIGNTOOL=
for %%p in (
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe"
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.22621.0\x64\signtool.exe"
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.19041.0\x64\signtool.exe"
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.18362.0\x64\signtool.exe"
    "C:\Program Files (x86)\Windows Kits\10\bin\10.0.17763.0\x64\signtool.exe"
) do (
    if exist %%p (
        set SIGNTOOL=%%p
        goto :found
    )
)

:: Try to find via where
where signtool.exe >nul 2>&1
if %errorlevel% equ 0 (
    for /f "delims=" %%i in ('where signtool.exe') do (
        set SIGNTOOL=%%i
        goto :found
    )
)

echo  [ERROR] signtool.exe not found.
echo.
echo  Install Windows SDK from:
echo  https://developer.microsoft.com/en-us/windows/downloads/windows-sdk/
echo.
pause
exit /b 1

:found
echo  Using signtool: %SIGNTOOL%
echo.

:: --- Check for code signing certificate ---
:: Method 1: PFX file in project directory
set PFX_PATH=%~dp0codesign.pfx
set PFX_PASS=

if exist "%PFX_PATH%" (
    echo  Found PFX certificate: %PFX_PATH%
    echo.
    set /p PFX_PASS="Enter PFX password (or press Enter for none): "
    if defined PFX_PASS (
        set PASS_ARG=/p "%PFX_PASS%"
    ) else (
        set PASS_ARG=
    )
    goto :sign
)

:: Method 2: Certificate from Windows Certificate Store
echo  No PFX file found in project directory.
echo.
echo  Looking for code signing certificates in Windows Store...
echo.

:: List available code signing certs
powershell -Command ^
    "$certs = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert; ^
     if ($certs.Count -eq 0) { ^
         Write-Host '  No code signing certificates found in CurrentUser\My store.'; ^
         Write-Host '  Run certmgr.msc to import your certificate.'; ^
         exit 1; ^
     } else { ^
         Write-Host ('  Found ' + $certs.Count + ' certificate(s):'); ^
         $i = 0; ^
         foreach ($c in $certs) { ^
             Write-Host ('  [' + $i + '] ' + $c.Subject + ' (Thumbprint: ' + $c.Thumbprint + ')'); ^
             $i++; ^
         }; ^
         exit 0; ^
     }"

if %errorlevel% neq 0 (
    echo.
    echo  To sign the exe you need a code signing certificate.
    echo  Options:
    echo    1. Place a .pfx file as "codesign.pfx" in this folder
    echo    2. Import certificate into Windows Certificate Store (certmgr.msc)
    echo    3. Purchase from a CA (DigiCert, Sectigo, etc.)
    echo.
    pause
    exit /b 1
)

echo.
set /p CERT_IDX="Select certificate number (0, 1, ...): "

:: Get thumbprint of selected cert
for /f "delims=" %%t in ('powershell -Command ^
    "$certs = @(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert); ^
     $idx = %CERT_IDX%; ^
     if ($idx -ge 0 -and $idx -lt $certs.Count) { ^
         Write-Output $certs[$idx].Thumbprint; ^
     }"') do set CERT_THUMB=%%t

if not defined CERT_THUMB (
    echo  [ERROR] Invalid selection.
    pause
    exit /b 1
)

echo.
echo  Using certificate thumbprint: %CERT_THUMB%
set SIGN_CMD="%SIGNTOOL%" sign /sha1 "%CERT_THUMB%" /tr http://timestamp.digicert.com /td sha256 /fd sha256 "%EXE_PATH%"
goto :do_sign

:sign
set SIGN_CMD="%SIGNTOOL%" sign /f "%PFX_PATH%" %PASS_ARG% /tr http://timestamp.digicert.com /td sha256 /fd sha256 "%EXE_PATH%"

:do_sign
echo.
echo  Signing: %EXE_PATH%
echo  Command: %SIGN_CMD%
echo.
%SIGN_CMD%

if %errorlevel% equ 0 (
    echo.
    echo  [DONE] hosting-tools.exe signed successfully.
    echo.
    echo  SmartScreen warning should no longer appear on other machines
    echo  that trust the signing certificate.
    echo.
    echo  Verify signature:
    "%SIGNTOOL%" verify /pa "%EXE_PATH%"
) else (
    echo.
    echo  [ERROR] Signing failed.
    echo  Common causes:
    echo    - Wrong PFX password
    echo    - Certificate expired
    echo    - Certificate does not have code signing EKU
)

echo.
pause

@echo off
setlocal
title Photobox Event Launcher

echo ================================================================
echo  MEMULAI PHOTOBOX EVENT (ngrok + API + Flutter Windows Kiosk)
echo ================================================================

where ngrok >nul 2>nul
if errorlevel 1 if not exist "%~dp0ngrok.exe" (
    echo [ERROR] ngrok tidak ditemukan.
    echo Pasang ngrok dan simpan authtoken pada PC ini, atau letakkan ngrok.exe di folder API.
    pause
    exit /b 1
)

echo [1/3] Menyalakan tunnel ngrok dengan domain gratis akun...
echo Menghentikan tunnel ngrok lama di PC ini agar domain tidak bentrok...
taskkill /F /IM ngrok.exe >nul 2>nul
timeout /t 2 /nobreak >nul
start "Photobox ngrok Tunnel" cmd /k ""%~dp0tunnel_ngrok.bat""
timeout /t 4 /nobreak >nul

set "DIGICAM_EXE=C:\Program Files (x86)\digiCamControl\CameraControl.exe"
if not exist "%DIGICAM_EXE%" set "DIGICAM_EXE=C:\Program Files\digiCamControl\CameraControl.exe"
if exist "%DIGICAM_EXE%" (
    echo Menjalankan digiCamControl...
    start "digiCamControl" "%DIGICAM_EXE%"
    timeout /t 3 /nobreak >nul
) else (
    echo [INFO] digiCamControl tidak ditemukan. Pastikan dibuka manual bila memakai kamera DSLR.
)

echo [2/3] Menjalankan API di port 3005...
cd /d "%~dp0"
set "CAMERA_DRIVER=digicam"
set "DIGICAM_URL=http://127.0.0.1:8080"
start "Photobox Event API" cmd /k "node app.js"
timeout /t 2 /nobreak >nul

echo [3/3] Menjalankan aplikasi kiosk Flutter Windows...
cd /d "%~dp0..\FRONTEND"
set "FLUTTER_CMD=flutter"
if exist "C:\flutter_path\flutter3.35.6.bat" set "FLUTTER_CMD=C:\flutter_path\flutter3.35.6.bat"
if "%FLUTTER_CMD%"=="flutter" (
    where flutter >nul 2>nul
    if errorlevel 1 (
        echo [ERROR] Flutter tidak ditemukan. Pasang Flutter dengan dukungan Windows desktop.
        pause
        exit /b 1
    )
)
start "Photobox Event Kiosk" cmd /k ""%FLUTTER_CMD%" run -d windows --release"
exit /b 0

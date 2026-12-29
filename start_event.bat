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

set "PUBLIC_BASE_URL="
echo [1/3] Memeriksa tunnel ngrok yang sudah aktif...
powershell -NoProfile -Command "try { $t = Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 2; if ($t.tunnels | Where-Object { $_.proto -eq 'https' -and $_.config.addr -match '(:|^)3005$' }) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
    echo Membuka tunnel ngrok baru ke port 3005...
    start "Photobox ngrok Tunnel" cmd /k ""%~dp0tunnel_ngrok.bat""
) else (
    echo Tunnel ngrok ke port 3005 sudah aktif; memakai tunnel itu.
)
powershell -NoProfile -Command "for ($i=0; $i -lt 15; $i++) { try { $t=Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 2; if ($t.tunnels | Where-Object { $_.proto -eq 'https' -and $_.config.addr -match '(:|^)3005$' }) { exit 0 } } catch {}; Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 (
    echo [ERROR] Tunnel ngrok belum aktif di PC ini. Periksa jendela ngrok.
    echo Jika domain sudah online, hentikan endpoint lama di dashboard ngrok atau PC lain.
    pause
    exit /b 1
)

set "DIGICAM_EXE=C:\Program Files (x86)\digiCamControl\CameraControl.exe"
if not exist "%DIGICAM_EXE%" set "DIGICAM_EXE=C:\Program Files\digiCamControl\CameraControl.exe"
tasklist /FI "IMAGENAME eq CameraControl.exe" /NH | findstr /I "CameraControl.exe" >nul
if not errorlevel 1 (
    echo digiCamControl sudah berjalan.
) else if exist "%DIGICAM_EXE%" (
    echo Menjalankan digiCamControl...
    start "digiCamControl" "%DIGICAM_EXE%"
    timeout /t 3 /nobreak >nul
) else (
    echo [INFO] digiCamControl tidak ditemukan. Pastikan dibuka manual bila memakai kamera DSLR.
)

echo [2/3] Memeriksa API di port 3005...
cd /d "%~dp0"
set "CAMERA_DRIVER=digicam"
set "DIGICAM_URL=http://127.0.0.1:8080"
echo Menunggu web server digiCamControl siap...
powershell -NoProfile -Command "$ok=$false; for ($i=0; $i -lt 30; $i++) { try { $r=Invoke-WebRequest 'http://127.0.0.1:8080/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400) { $ok=$true; break } } catch {}; Start-Sleep -Seconds 1 }; if (-not $ok) { exit 1 }" >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Web server digiCamControl di port 8080 belum siap.
    echo Periksa kamera, aktifkan Web Server pada digiCamControl, lalu jalankan launcher lagi.
    pause
    exit /b 1
)
powershell -NoProfile -Command "try { $r = Invoke-RestMethod 'http://127.0.0.1:3005/' -TimeoutSec 2; if ($r.name -eq 'Diceritakita') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
    netstat -ano -p tcp | findstr /R /C:":3005 .*LISTENING" >nul
    if errorlevel 1 (
        echo Menjalankan API baru...
        start "Photobox Event API" cmd /k "node app.js"
        timeout /t 2 /nobreak >nul
    ) else (
        echo [ERROR] Port 3005 dipakai aplikasi lain, bukan API Photobox.
        echo Tutup aplikasi yang memakai port 3005, lalu jalankan launcher lagi.
        pause
        exit /b 1
    )
) else (
    echo API Photobox di port 3005 sudah aktif; memakai API itu.
)

echo Menunggu API siap...
powershell -NoProfile -Command "$ok=$false; for ($i=0; $i -lt 30; $i++) { try { $r=Invoke-RestMethod 'http://127.0.0.1:3005/' -TimeoutSec 2; if ($r.name -eq 'Diceritakita') { $ok=$true; break } } catch {}; Start-Sleep -Seconds 1 }; if (-not $ok) { exit 1 }" >nul 2>nul
if errorlevel 1 (
    echo [ERROR] API belum siap. Periksa jendela Photobox Event API.
    pause
    exit /b 1
)

echo [3/3] Menjalankan aplikasi kiosk Flutter Windows...
cd /d "%~dp0..\FRONTEND" || (echo [ERROR] Folder FRONTEND tidak ditemukan. & pause & exit /b 1)
if not exist pubspec.yaml (echo [ERROR] pubspec.yaml tidak ditemukan di folder FRONTEND. & pause & exit /b 1)
set "RELEASE=build\windows\x64\runner\Release"
if exist "%RELEASE%\photobox_pro.exe" if exist "%RELEASE%\data\app.so" (
    powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $stamp=Get-Item 'build\event-build.stamp' -ErrorAction SilentlyContinue; if ($null -eq $stamp) { exit 1 }; $newer=@(Get-ChildItem lib,assets,configs,windows\runner -File -Recurse -Force; Get-Item windows\CMakeLists.txt,pubspec.yaml,pubspec.lock,.env -Force) | Where-Object { $_.LastWriteTimeUtc -gt $stamp.LastWriteTimeUtc } | Select-Object -First 1; if ($newer) { exit 1 }; exit 0"
    if not errorlevel 1 goto launch
)
echo Menyiapkan versi terbaru aplikasi kiosk...
set "FLUTTER_CMD=flutter"
if exist "%USERPROFILE%\flutter\bin\flutter.bat" (
    set "PATH=%USERPROFILE%\flutter\bin;%PATH%"
    set "FLUTTER_CMD=%USERPROFILE%\flutter\bin\flutter.bat"
)
if exist "C:\flutter_path\flutter3.35.6.bat" set "FLUTTER_CMD=C:\flutter_path\flutter3.35.6.bat"
if exist "%~dp0..\FRONTEND\flutter\bin\flutter.bat" set "FLUTTER_CMD=%~dp0..\FRONTEND\flutter\bin\flutter.bat"
if exist "%~dp0..\FRONTEND\bin\flutter.bat" set "FLUTTER_CMD=%~dp0..\FRONTEND\bin\flutter.bat"
if "%FLUTTER_CMD%"=="flutter" (
    where flutter >nul 2>nul
    if errorlevel 1 (
        echo [ERROR] Proyek FRONTEND ditemukan, tetapi Flutter SDK tidak ditemukan.
        echo Tambahkan folder bin dari Flutter SDK ke PATH, lalu buka Command Prompt baru.
        pause
        exit /b 1
    )
)
if "%FLUTTER_CMD%"=="flutter" (
    call flutter build windows --release
) else (
    call "%FLUTTER_CMD%" build windows --release
)
if errorlevel 1 (
    echo [ERROR] Build Flutter gagal. Periksa pesan di atas dan versi Flutter SDK.
    pause
    exit /b 1
)
if not exist "%RELEASE%\photobox_pro.exe" (
    echo [ERROR] File aplikasi hasil build tidak ditemukan.
    pause
    exit /b 1
)
echo build-ok>build\event-build.stamp
:launch
start "Photobox Event Kiosk" /d "%CD%\%RELEASE%" "%CD%\%RELEASE%\photobox_pro.exe"
exit /b 0

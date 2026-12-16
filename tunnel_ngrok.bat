@echo off
setlocal
title Photobox Event ngrok Tunnel

set "TUNNEL_EXE=ngrok"
where ngrok >nul 2>nul
if errorlevel 1 (
    if exist "%~dp0ngrok.exe" (
        set "TUNNEL_EXE=%~dp0ngrok.exe"
    ) else (
        echo [ERROR] ngrok tidak ditemukan.
        echo Pasang ngrok atau letakkan ngrok.exe di folder API.
        pause
        exit /b 1
    )
)

echo Membuka API localhost port 3005 dengan domain gratis ngrok akun...
echo Biarkan jendela ini terbuka selama acara.
powershell -NoProfile -Command "try { $t = Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 2; if ($t.tunnels | Where-Object { $_.proto -eq 'https' -and $_.config.addr -match '(:|^)3005$' }) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 (
    echo Tunnel ngrok ke port 3005 sudah aktif. Tidak membuat endpoint duplikat.
    exit /b 0
)
"%TUNNEL_EXE%" http 3005
pause

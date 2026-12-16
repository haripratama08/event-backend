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
"%TUNNEL_EXE%" http 3005
pause

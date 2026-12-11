@echo off
rem Lets admins watch the live video from a phone or any computer (2026-12-11).
rem Downloads cloudflared.exe (Cloudflare's free tunnel, no account needed)
rem into this folder and turns on REMOTE_VIEW in .env. Run it once, then
rem close the Gesture Engine window and start start_engine.bat again.
rem Only admins logged in to the website can open the video.

title Remote viewing setup
cd /d "%~dp0"

if not exist ".env" goto not_set_up

if exist "cloudflared.exe" goto turn_on
echo Downloading cloudflared.exe from Cloudflare (about 60 MB)...
curl.exe -L --fail -o cloudflared.download https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
if errorlevel 1 goto failed
move /y cloudflared.download cloudflared.exe >nul

:turn_on
findstr /b /i /c:"REMOTE_VIEW=true" ".env" >nul
if not errorlevel 1 goto done
>>".env" echo.
>>".env" echo # Watch the live video from any device (setup_remote_view.bat)
>>".env" echo REMOTE_VIEW=true

:done
echo.
echo Remote viewing is on. Next:
echo   1. Close the "Gesture Engine" window.
echo   2. Double-click start_engine.bat.
echo   3. Wait for the line: [REMOTE VIEW] Admins can now watch the live video from any device
echo To turn it off again: open .env, change REMOTE_VIEW=true to REMOTE_VIEW=false, restart the engine.
echo.
pause
exit /b 0

:not_set_up
echo The Gesture Engine is not set up on this laptop yet.
echo Run setup_engine.bat first (double-click it), then this file again.
echo.
pause
exit /b 1

:failed
if exist "cloudflared.download" del "cloudflared.download"
echo.
echo The download failed. Check the internet connection and double-click this file again.
echo.
pause
exit /b 1

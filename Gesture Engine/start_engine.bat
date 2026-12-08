@echo off
rem Starts the Gesture Engine without VS Code and restarts it if it stops.
rem Put a shortcut to this file in the Windows Startup folder (Win+R,
rem shell:startup) so the engine starts by itself when the gym laptop logs in.
rem Keep this window open (minimize it): closing it stops attendance and the
rem Gesture Monitor.

title Gesture Engine
cd /d "%~dp0"

:loop
echo.
echo [%date% %time%] Starting Gesture Engine...
"venv\Scripts\python.exe" main.py
echo.
echo [%date% %time%] Gesture Engine stopped. Restarting in 10 seconds (close this window to stop it).
timeout /t 10 /nobreak >nul
goto loop

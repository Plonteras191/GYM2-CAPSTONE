@echo off
rem For testing on the developer laptop only: starts the Gesture Engine with the
rem LOCAL website (localhost) instead of the live one in .env. The gym laptop
rem uses start_engine.bat. Run "php artisan serve" in the backend folder first.

title Gesture Engine (LOCAL website)
cd /d "%~dp0"
set LARAVEL_API_URL=http://127.0.0.1:8000/api
"venv\Scripts\python.exe" main.py
echo.
pause

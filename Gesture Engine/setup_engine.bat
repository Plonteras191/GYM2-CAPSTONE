@echo off
rem One-time setup of the Gesture Engine on a new laptop: double-click it.
rem Needs Python 3.10 and internet. Installs the engine's packages into "venv",
rem downloads the face models and creates .env (the settings file).
rem Safe to run again: it only adds what is missing. Run it again after an
rem update that changes requirements.txt.

title Gesture Engine setup
cd /d "%~dp0"

echo Checking for Python 3.10...
set "PY="
py -3.10 -c "import sys" >nul 2>&1 && set "PY=py -3.10"
if not defined PY python -c "import sys; sys.exit(sys.version_info[:2] != (3, 10))" >nul 2>&1 && set "PY=python"
if not defined PY goto no_python

if exist "venv\Scripts\python.exe" goto install
echo.
echo Creating the venv folder...
%PY% -m venv venv
if errorlevel 1 goto failed

:install
echo.
echo Installing packages. This takes a few minutes the first time...
"venv\Scripts\python.exe" -m pip install --upgrade pip
"venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed

echo.
echo Downloading the face models...
"venv\Scripts\python.exe" scripts\download_face_models.py
if errorlevel 1 goto failed

if exist ".env" goto done
copy ".env.example" ".env" >nul
echo.
echo Created .env. Fill it in, save it and close Notepad:
echo   LARAVEL_API_URL  the Railway backend address, ending in /api
echo   AI_ENGINE_TOKEN  same value as AI_ENGINE_TOKEN in Railway, backend service, Variables
echo   CCTV_2_URL, CCTV_2_MAC and CAMERA_SOURCE  the gym CCTV
start /wait notepad ".env"

:done
echo.
echo Setup finished. Next:
echo   1. Double-click start_engine.bat and check that the camera connects.
echo   2. To start it with Windows: press Win+R, type shell:startup, press Enter,
echo      and put a shortcut to start_engine.bat in the folder that opens.
echo.
pause
exit /b 0

:no_python
echo.
echo Python 3.10 is not installed.
echo Download "Windows installer 64-bit" from:
echo   https://www.python.org/downloads/release/python-31011/
echo When installing, tick "Add python.exe to PATH". Then double-click this file again.
echo.
pause
exit /b 1

:failed
echo.
echo Setup stopped because of the error above. Check the internet connection
echo and double-click setup_engine.bat again.
echo.
pause
exit /b 1

@echo off
setlocal
cd /d "%~dp0"

echo ================================================
echo   imaprtusd dd downlaoder - One-Click Setup
echo ================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
  echo [!] Python 3 was not found on your computer.
  echo     Please install Python 3.10+ from https://www.python.org/downloads/
  echo     (Make sure to check "Add Python to PATH" during installation.)
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [i] FFmpeg was not found. It is needed to save compact 1080p MP4 files.
  choice /C YN /M "Install FFmpeg automatically now using winget"
  if errorlevel 2 (
    echo     Skipping FFmpeg install. You can run setup_ffmpeg.bat later.
  ) else (
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
  )
)

if not exist ".venv" (
  echo [i] Creating isolated virtual environment (.venv)...
  python -m venv .venv
)

call ".venv\Scripts\activate.bat"
echo [i] Installing dependencies...
python -m pip install --upgrade pip --quiet
pip install -r requirements.txt --quiet

echo [i] Launching imaprtusd dd downlaoder...
python app.py

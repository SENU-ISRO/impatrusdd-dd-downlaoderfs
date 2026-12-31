@echo off
setlocal
echo Building imaprtusd-dd-downlaoder.exe with PyInstaller...
python -m pip install --upgrade pip
pip install -r requirements.txt
pyinstaller --noconfirm --clean --onefile --windowed --name "imaprtusd-dd-downlaoder" app.py
echo.
echo Build complete! Find your executable at:
echo   dist\imaprtusd-dd-downlaoder.exe
echo.
echo Note: Ensure ffmpeg.exe is installed on PATH (e.g. winget install Gyan.FFmpeg)
echo       so the app can compress downloaded HLS segments into compact 1080p MP4 files.
pause

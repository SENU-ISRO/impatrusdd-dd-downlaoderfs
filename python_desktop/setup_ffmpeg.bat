@echo off
setlocal
echo Installing FFmpeg via Windows Package Manager (winget)...
winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
echo.
echo If installation succeeded, close and reopen imaprtusd-dd-downlaoder.exe
echo so it detects ffmpeg.exe on your PATH.
pause

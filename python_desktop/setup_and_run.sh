#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "================================================"
echo "  imaprtusd dd downlaoder - One-Click Setup"
echo "================================================"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[!] python3 is required. Install Python 3.10+ and re-run this script."
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[i] Tip: Install FFmpeg to compress lectures into compact 1080p MP4 files:"
  echo "    macOS: brew install ffmpeg"
  echo "    Ubuntu/Debian: sudo apt install ffmpeg"
fi

if [ ! -d ".venv" ]; then
  echo "[i] Creating virtual environment (.venv)..."
  python3 -m venv .venv
fi

# shellcheck disable=SC1091
source ".venv/bin/activate"
python -m pip install --upgrade pip --quiet
pip install -r requirements.txt --quiet

echo "[i] Launching imaprtusd dd downlaoder..."
python app.py "$@"

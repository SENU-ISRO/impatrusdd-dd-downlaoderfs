#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -m pip install --upgrade pip
python3 -m pip install -r requirements.txt
pyinstaller --noconfirm --clean --onefile --windowed --name "imaprtusd-dd-downlaoder" app.py
echo "Built executable in python_desktop/dist/"

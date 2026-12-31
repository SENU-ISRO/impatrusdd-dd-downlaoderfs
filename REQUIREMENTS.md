# Software Requirements — imaprtusd dd downlaoder

Everything you need to download and install to run **imaprtusd dd downlaoder**, depending on which version you use.

---

## Option 1: Windows Executable (`.exe`) — Easiest

For users downloading `imaprtusd-dd-downlaoder-windows.zip` from GitHub **Releases** or **Actions**:

| Requirement | Needed? | Notes / Install |
| --- | --- | --- |
| **Windows 10 / 11 (64-bit)** | Required | Runs `imaprtusd-dd-downlaoder.exe` directly |
| **FFmpeg** | Required for `.mp4` compression | Run `setup_ffmpeg.bat` once (or `winget install Gyan.FFmpeg`). Needed to convert downloaded HLS chunks into compact 1080p `.mp4` files |
| **Python** | **Not needed** | Already bundled inside the `.exe` |
| **Node.js** | **Not needed** | Only for the Web PWA |
| **VLC Media Player** | Optional (Recommended) | Best player for H.265/HEVC (`mp4-hevc`) and dual-track `.mkv` files |

---

## Option 2: Python Desktop App (From Source)

For running or modifying `python_desktop/` on Windows, macOS, or Linux:

### System Software
1. **Python 3.10 or newer** (includes `tkinter` for the GUI)
   - Windows: Download from [python.org/downloads](https://www.python.org/downloads/) — check **"Add Python to PATH"** during setup.
   - macOS: `brew install python python-tk`
   - Ubuntu / Debian: `sudo apt install python3 python3-venv python3-tk`
2. **FFmpeg** (required for 1080p compact `.mp4` / `.mkv` encoding)
   - Windows: `winget install Gyan.FFmpeg` (or double-click `python_desktop\setup_ffmpeg.bat`)
   - macOS: `brew install ffmpeg`
   - Ubuntu / Debian: `sudo apt install ffmpeg`

### Python Packages (`python_desktop/requirements.txt`)
Installed automatically by `setup_and_run.bat` (Windows) or `setup_and_run.sh` (macOS/Linux):
- `requests>=2.31.0` — HTTP requests & resumable chunk downloads
- `pycryptodome>=3.20.0` — AES-128 HLS segment decryption
- `keyring>=25.0.0` — Encrypted OS Credential Manager / Keychain login saving (optional remember-me)
- `pyinstaller>=6.6.0` — Optional, used only to package a standalone `.exe` binary

Manual install command:
```bash
pip install -r python_desktop/requirements.txt
```

---

## Option 3: Web PWA (Browser App)

For running the React / TypeScript Progressive Web App locally:

### System Software
- **Node.js 18+** (includes `npm`) — Download from [nodejs.org](https://nodejs.org/)
- **Modern browser** — Chrome, Edge, Firefox, or Safari (Chrome/Edge recommended for PWA install)

### Node Packages (`package.json`)
Installed automatically with:
```bash
npm install
```
Main runtime libraries:
- `react` & `react-dom` (v19)
- `lucide-react` (icons)
- `tailwindcss` & `@tailwindcss/vite` (v4 styling)
- `vite` & `vite-plugin-pwa` (dev server, build & offline service worker)
- `typescript` (type checking)

Run commands:
```bash
npm run dev      # Start local dev server
npm run build    # Build production static files into dist/
npm run lint     # Type-check with tsc --noEmit
```

---

## Hardware & Network Recommendations

- **Internet Connection:** Needed only while downloading lecture segments (resumable if Wi-Fi drops).
- **Disk Space:**
  - Compact 1080p H.265/HEVC (`.mp4`): **~350 MB** per 50-minute lecture
  - Universal 1080p H.264 (`.mp4`): **~580 MB** per 50-minute lecture
  - Temporary raw HLS chunks during download: **~1.5–1.8 GB** per 50-minute 1080p lecture (freed once encoded if you delete the temp folder)
- **Authorized Access:** A valid college/Impartus login (and temporary `.m3u8` URL / session token copied from your own logged-in browser) is required to download real campus lectures.

---

## Quick Verification Commands

Run these in a terminal to check if required tools are installed and available on your `PATH`:

```bash
python --version   # or python3 --version (expect 3.10+)
ffmpeg -version    # verifies FFmpeg installation
node --version     # only needed for Web PWA (expect 18+)
npm --version      # only needed for Web PWA
```

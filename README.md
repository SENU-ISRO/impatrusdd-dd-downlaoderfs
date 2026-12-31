# imaprtusd dd downlaoder

An open-source, offline-first **lecture downloader and dual-camera viewer** inspired by [`paljsingh/impartus-downloader`](https://github.com/paljsingh/impartus-downloader) and [`pnicto/impartus-video-downloader`](https://github.com/pnicto/impartus-video-downloader) (GPL-3.0).

Includes **both**:
1. **Desktop Python App (`.exe` for Windows)** inside `python_desktop/` — resumable HLS downloads, AES-128 decryption (RFC 8216 IV derivation), and compact **1080p Full HD `.mp4`** compression.
2. **Mobile-first Web PWA** at the repo root — Material 3 courses browser, dual-camera player, synced chat captions (`.srt`/`.vtt`), cross-semester search, resumable queue demo, and interactive `.m3u8` parser lab.

> Full list of what to download and install: see **[`REQUIREMENTS.md`](REQUIREMENTS.md)** (and [`python_desktop/requirements.txt`](python_desktop/requirements.txt) for Python packages).

---

## Easiest Download & Setup (Windows — No Coding Needed)

1. Go to the **Releases** tab on the right (or **Actions → Build Windows EXE → Artifacts**).
2. Download **`imaprtusd-dd-downlaoder-windows.zip`** and extract it.
3. If you do not have FFmpeg installed yet, double-click **`setup_ffmpeg.bat`** once (runs `winget install Gyan.FFmpeg`).
4. Double-click **`imaprtusd-dd-downlaoder.exe`** to open the desktop app.
5. On the **College Login & Courses** tab, sign in to **`https://a.impartus.com`** with your college ID/password (or paste an SSO token) to browse subscribed courses, lecture videos, full details, chat captions (`.srt`), and **Backpack notes/slides**—or switch to **Downloader & Resume** to paste any `.m3u8` link directly (`1080` + `mp4-hevc` default).

*(If a download stops midway due to Wi-Fi drop, close and reopen the app and click **Resume Existing Folder**—it checks `checkpoint.json` and completed `.ts` chunks so you never re-download finished segments.)*

---

## 1080p Full HD · Small File Size Output

| Preset | Container & Codec | Typical 50-min 1080p Lecture | Best For |
| --- | --- | --- | --- |
| **`mp4-hevc`** *(default)* | `.mp4` · H.265 CRF 27 · AAC 64k mono | **~350 MB** *(~76% smaller)* | Smallest storage with sharp whiteboard text |
| **`mp4-h264`** | `.mp4` · H.264 CRF 26 · AAC 96k mono | **~580 MB** *(~64% smaller)* | Plays on every phone, browser, and TV |
| **`mkv-copy`** | `.mkv` · Stream copy (`-c copy`) | **~1.5–1.8 GB** *(raw)* | Fastest muxing & dual switchable camera tracks |

All `.mp4` exports include `-movflags +faststart` for instant seeking on Android and desktop players.

---

## Run From Python Source (One-Click Scripts)

### Windows
Double-click `python_desktop\setup_and_run.bat`. It automatically checks Python & FFmpeg, creates a virtual environment (`.venv`), installs requirements, and launches the desktop app.

### macOS / Linux
```bash
chmod +x python_desktop/setup_and_run.sh
./python_desktop/setup_and_run.sh
```

### Build Your Own `.exe` Locally
```bat
cd python_desktop
build_exe.bat
```
Output executable: `python_desktop\dist\imaprtusd-dd-downlaoder.exe`.

---

## Run the Web PWA Locally

```bash
npm install
npm run dev
```

To build production static files (`dist/`):
```bash
npm run build
```

---

## Folder Structure

```text
├── .github/workflows/build-exe.yml   # Auto-builds Windows EXE + ZIP on push/tag
├── python_desktop/                   # Desktop Python app (CLI + Tkinter GUI)
│   ├── app.py                        # Main GUI + CLI launcher
│   ├── downloader.py                 # Resumable segment engine + checkpoint.json
│   ├── encoder.py                    # Safe FFmpeg 1080p MP4 / MKV builder
│   ├── hls_parser.py                 # .m3u8 parser + RFC 8216 IV generator
│   ├── impartus_client.py            # Authorized campus API session helper
│   ├── setup_and_run.bat / .sh       # One-click source setup launchers
│   ├── setup_ffmpeg.bat              # One-click Windows FFmpeg helper
│   └── build_exe.bat / .sh           # Local PyInstaller EXE packagers
└── src/                              # React + TypeScript + Tailwind PWA
```

---

## License & Responsible Use

Distributed under the **GNU General Public License v3.0 (GPL-3.0)**, inspired by `paljsingh/impartus-downloader` and `pnicto/impartus-video-downloader`.

Use this tool **only** for personal offline study of lecture recordings you are authorized to access through your institution.

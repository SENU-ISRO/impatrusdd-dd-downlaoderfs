# imaprtusd dd downlaoder — Python Desktop Companion

An open-source, EXE-ready Python desktop downloader inspired by [`paljsingh/impartus-downloader`](https://github.com/paljsingh/impartus-downloader) (GPL-3.0). It complements the web PWA in the root folder with native desktop HLS fetching, AES-128 decryption, checkpoint-based resume, and **compact 1080p Full HD `.mp4` encoding**.

## Features

- **Desktop GUI & CLI:** Double-click `imaprtusd-dd-downlaoder.exe` for the Tkinter desktop window, or pass `--url` for headless CLI downloads.
- **Resumable Segment Tracing:** Saves every completed `.ts` segment inside `<work_dir>/segments/` and logs progress in `checkpoint.json`. If Wi-Fi drops, re-running skips completed segments and resumes straight from the next missing chunk.
- **AES-128 + RFC 8216 Default IV:** Handles explicit `IV=` and automatically derives the 16-byte big-endian IV from `EXT-X-MEDIA-SEQUENCE` when omitted.
- **1080p HD, Low File Size (`.mp4`):**
  - `mp4-hevc` (default): `libx265`, CRF 27, mono 64k AAC, `-tag:v hvc1`, `+faststart` (~70–76% smaller than raw HLS on lecture whiteboards)
  - `mp4-h264`: `libx264`, CRF 26, mono 96k AAC, universal playback compatibility
  - `mkv-copy`: zero re-encoding (`-c copy`) with switchable dual camera tracks
- **Optional Dual View:** Downloads both regular and board/flipped `.m3u8` streams and merges them side-by-side (`hstack`) in `.mp4` or as two video tracks in `.mkv`.

## Quick Start (Python)

```bash
cd python_desktop
pip install -r requirements.txt
python app.py
```

CLI example (resumes automatically if interrupted):

```bash
python app.py \
  --url "https://your-campus-server/path/master.m3u8" \
  --name "ee301_laplace" \
  --quality 1080 \
  --format mp4-hevc \
  --work-dir "./downloads/ee301_laplace" \
  --referer "https://your-campus-server/" \
  --token "YOUR_SESSION_TOKEN"
```

## Build Standalone Windows `.exe`

### Option A — Automatically on GitHub (Recommended)
Push this repository to GitHub. The included workflow `.github/workflows/build-exe.yml` builds `imaprtusd-dd-downlaoder.exe` on a Windows runner automatically—download it from the repository **Actions → Build Windows EXE → Artifacts** tab (or from **Releases** when you push a `v*` tag).

### Option B — Locally on Windows
```bat
cd python_desktop
build_exe.bat
```
Output: `python_desktop\dist\imaprtusd-dd-downlaoder.exe`.

> **FFmpeg Note:** Install FFmpeg (`winget install Gyan.FFmpeg` on Windows) so the executable can merge and compress downloaded segments into compact 1080p `.mp4` files.

## License & Responsible Use

Released under **GPL-3.0**, inspired by `paljsingh/impartus-downloader` and `pnicto/impartus-video-downloader`. Use strictly for personal offline study of lectures you are authorized to access.

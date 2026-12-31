"""
imaprtusd dd downlaoder — Python Desktop Companion (EXE-ready).

Inspired by paljsingh/impartus-downloader (GPL-3.0).
Features:
- Easy double-click Desktop GUI (Tkinter — built into Python, compiles cleanly to Windows .exe)
- Saved preferences (~/.imaprtusd_downloader/config.json) — never stores passwords/tokens
- One-click "Resume Existing Folder" button to trace & finish half-failed downloads from checkpoint.json
- 1080p Full HD compact MP4 output (H.265/HEVC CRF 27 default, H.264 CRF 26, or MKV stream copy)
- CLI mode for automation
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import Dict, Optional

from downloader import download_hls_resumable, safe_slug
from encoder import build_ffmpeg_args, encode_lecture, find_ffmpeg

CONFIG_PATH = Path.home() / ".imaprtusd_downloader" / "config.json"


def load_user_config() -> Dict:
    try:
        if CONFIG_PATH.exists():
            data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def save_user_config(data: Dict) -> None:
    """Persist safe non-secret preferences only (never saves tokens/passwords)."""
    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        safe = {
            "output_dir": data.get("output_dir", ""),
            "referer": data.get("referer", ""),
            "quality": int(data.get("quality", 1080)),
            "format": str(data.get("format", "mp4-hevc")),
        }
        CONFIG_PATH.write_text(json.dumps(safe, indent=2), encoding="utf-8")
    except Exception:
        pass


def run_cli(args: argparse.Namespace) -> int:
    work_dir = Path(args.work_dir or f"./downloads/{safe_slug(args.name)}")
    ext = "mkv" if args.format == "mkv-copy" else "mp4"
    out_file = Path(args.output or (work_dir / f"{safe_slug(args.name)}_{args.quality}p.{ext}"))

    headers: Dict[str, str] = {}
    if args.user_agent:
        headers["User-Agent"] = args.user_agent
    if args.referer:
        headers["Referer"] = args.referer
    if args.token:
        headers["Authorization"] = f"Bearer {args.token}"

    def log_progress(done: int, total: int, msg: str) -> None:
        pct = int((done / max(1, total)) * 100)
        print(f"[{pct:3d}%] {msg}", flush=True)

    print(f"Downloading into checkpoint folder: {work_dir}")
    local_m3u8 = download_hls_resumable(
        playlist_url=args.url,
        work_dir=work_dir,
        target_height=args.quality,
        headers=headers or None,
        on_progress=log_progress,
    )

    board_m3u8: Optional[Path] = None
    if args.board_url:
        board_dir = work_dir / "board_view"
        print(f"Downloading board/flipped view into: {board_dir}")
        board_m3u8 = download_hls_resumable(
            playlist_url=args.board_url,
            work_dir=board_dir,
            target_height=args.quality,
            headers=headers or None,
            on_progress=log_progress,
        )

    sub_path = Path(args.srt) if args.srt else None

    if args.no_encode:
        preview_cmd = " ".join(
            build_ffmpeg_args(local_m3u8, out_file, args.format, args.quality, board_m3u8, sub_path)
        )
        print("Saved local playlist:", local_m3u8)
        print("FFmpeg command:\n", preview_cmd)
        return 0

    print(f"Encoding {args.quality}p output ({args.format}) -> {out_file}")
    encode_lecture(
        regular_m3u8=local_m3u8,
        output_file=out_file,
        output_format=args.format,
        target_height=args.quality,
        board_m3u8=board_m3u8,
        subtitle_srt=sub_path,
    )
    print(f"Finished! Saved offline video: {out_file}")
    return 0


class DesktopApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("imaprtusd dd downlaoder — 1080p Compact MP4")
        self.root.geometry("720x580")
        self.root.minsize(640, 500)
        self._cancel_flag = False

        cfg = load_user_config()
        default_dir = cfg.get("output_dir") or str(Path.home() / "Downloads" / "imaprtusd_lectures")

        self.url_var = tk.StringVar()
        self.board_url_var = tk.StringVar()
        self.name_var = tk.StringVar(value="lecture_01")
        self.dir_var = tk.StringVar(value=default_dir)
        self.referer_var = tk.StringVar(value=cfg.get("referer", ""))
        self.token_var = tk.StringVar()
        self.quality_var = tk.IntVar(value=int(cfg.get("quality", 1080)))
        self.format_var = tk.StringVar(value=str(cfg.get("format", "mp4-hevc")))
        self.status_var = tk.StringVar(
            value="Ready — paste an authorized .m3u8 URL, or click 'Resume Existing Folder' to continue a stopped download."
        )
        self.progress_var = tk.DoubleVar(value=0.0)

        self._build_ui()

    def _build_ui(self) -> None:
        frame = ttk.Frame(self.root, padding=14)
        frame.pack(fill="both", expand=True)

        header = ttk.Frame(frame)
        header.pack(fill="x", pady=(0, 8))
        title_box = ttk.Frame(header)
        title_box.pack(side="left", fill="x", expand=True)
        ttk.Label(title_box, text="imaprtusd dd downlaoder", font=("Segoe UI", 15, "bold")).pack(anchor="w")

        has_ffmpeg = find_ffmpeg() is not None
        ffmpeg_note = "FFmpeg ready" if has_ffmpeg else "FFmpeg not found (required for .mp4 compression)"
        ttk.Label(
            title_box,
            text=f"Easy resumable HLS downloader · Default 1080p compact MP4 · {ffmpeg_note}",
            foreground="#0D9488" if has_ffmpeg else "#B45309",
        ).pack(anchor="w")

        if not has_ffmpeg:
            ttk.Button(header, text="How to Setup FFmpeg", command=self._show_ffmpeg_help).pack(side="right", padx=(8, 0))

        grid = ttk.Frame(frame)
        grid.pack(fill="x")
        grid.columnconfigure(1, weight=1)

        def row(r: int, label: str, var: tk.StringVar, show: str = "") -> None:
            ttk.Label(grid, text=label).grid(row=r, column=0, sticky="w", pady=4, padx=(0, 8))
            ttk.Entry(grid, textvariable=var, show=show).grid(row=r, column=1, sticky="ew", pady=4)

        row(0, "Lecture Name:", self.name_var)
        row(1, "Primary .m3u8 URL:", self.url_var)
        row(2, "Board .m3u8 (optional):", self.board_url_var)
        row(3, "Referer Header (opt):", self.referer_var)
        row(4, "Auth Token (session only):", self.token_var, show="*")

        dir_row = ttk.Frame(grid)
        dir_row.grid(row=5, column=1, sticky="ew", pady=4)
        dir_row.columnconfigure(0, weight=1)
        ttk.Label(grid, text="Output Folder:").grid(row=5, column=0, sticky="w", pady=4, padx=(0, 8))
        ttk.Entry(dir_row, textvariable=self.dir_var).grid(row=0, column=0, sticky="ew")
        ttk.Button(dir_row, text="Browse", command=self._pick_dir).grid(row=0, column=1, padx=(6, 0))

        opts = ttk.Frame(frame)
        opts.pack(fill="x", pady=10)
        ttk.Label(opts, text="Quality:").pack(side="left")
        ttk.Combobox(opts, textvariable=self.quality_var, values=[1080, 720, 360], width=8, state="readonly").pack(
            side="left", padx=(6, 18)
        )
        ttk.Label(opts, text="Format:").pack(side="left")
        ttk.Combobox(
            opts,
            textvariable=self.format_var,
            values=["mp4-hevc", "mp4-h264", "mkv-copy"],
            width=12,
            state="readonly",
        ).pack(side="left", padx=6)
        ttk.Label(opts, text="(mp4-hevc = smallest 1080p MP4)", foreground="#0D9488").pack(side="left", padx=8)

        btns = ttk.Frame(frame)
        btns.pack(fill="x", pady=4)
        self.start_btn = ttk.Button(btns, text="Download / Resume", command=self._start_download)
        self.start_btn.pack(side="left")
        self.resume_btn = ttk.Button(btns, text="Resume Existing Folder", command=self._pick_resume_folder)
        self.resume_btn.pack(side="left", padx=8)
        self.pause_btn = ttk.Button(btns, text="Pause & Save Checkpoint", command=self._pause, state="disabled")
        self.pause_btn.pack(side="left")

        ttk.Progressbar(frame, variable=self.progress_var, maximum=100).pack(fill="x", pady=(12, 4))
        ttk.Label(frame, textvariable=self.status_var, wraplength=680).pack(anchor="w")

        self.log_box = tk.Text(frame, height=10, state="disabled", wrap="word", font=("Consolas", 9))
        self.log_box.pack(fill="both", expand=True, pady=(8, 0))

    def _show_ffmpeg_help(self) -> None:
        messagebox.showinfo(
            "Install FFmpeg (One-Time Setup)",
            "FFmpeg compresses downloaded HLS chunks into small, crisp 1080p .mp4 files.\n\n"
            "Windows (recommended): Run setup_ffmpeg.bat or execute:\n"
            "  winget install Gyan.FFmpeg\n\n"
            "macOS:\n"
            "  brew install ffmpeg\n\n"
            "Ubuntu / Debian:\n"
            "  sudo apt install ffmpeg\n\n"
            "After installing, close and reopen this app.",
        )

    def _pick_dir(self) -> None:
        chosen = filedialog.askdirectory(initialdir=self.dir_var.get())
        if chosen:
            self.dir_var.set(chosen)

    def _pick_resume_folder(self) -> None:
        chosen = filedialog.askdirectory(initialdir=self.dir_var.get(), title="Select partial download folder")
        if not chosen:
            return
        folder = Path(chosen)
        cp_path = folder / "checkpoint.json"
        if not cp_path.exists():
            messagebox.showwarning(
                "No Checkpoint Found",
                f"No checkpoint.json was found in:\n{folder}\n\n"
                "Select the lecture subfolder created during an earlier download.",
            )
            return
        try:
            cp = json.loads(cp_path.read_text(encoding="utf-8"))
        except Exception as exc:
            messagebox.showerror("Checkpoint Error", f"Could not read checkpoint.json:\n{exc}")
            return

        playlist_url = cp.get("playlist_url", "")
        done_count = len(cp.get("completed_segments", []))
        total_count = cp.get("total_segments", 0)
        if playlist_url:
            self.url_var.set(playlist_url)
        self.name_var.set(folder.name)
        self.dir_var.set(str(folder.parent))
        self.status_var.set(
            f"Loaded checkpoint: {done_count}/{total_count} segments already saved. Click 'Download / Resume' to finish."
        )
        self._append_log(f"Loaded checkpoint from {cp_path} ({done_count}/{total_count} complete).")

    def _append_log(self, line: str) -> None:
        def update() -> None:
            self.log_box.configure(state="normal")
            self.log_box.insert("end", line + "\n")
            self.log_box.see("end")
            self.log_box.configure(state="disabled")

        self.root.after(0, update)

    def _pause(self) -> None:
        self._cancel_flag = True
        self.status_var.set("Saving checkpoint after current segment...")

    def _start_download(self) -> None:
        url = self.url_var.get().strip()
        if not url.startswith(("http://", "https://")):
            messagebox.showwarning("Invalid URL", "Please enter a valid http:// or https:// .m3u8 playlist URL.")
            return

        save_user_config(
            {
                "output_dir": self.dir_var.get().strip(),
                "referer": self.referer_var.get().strip(),
                "quality": int(self.quality_var.get()),
                "format": self.format_var.get(),
            }
        )

        self._cancel_flag = False
        self.start_btn.configure(state="disabled")
        self.resume_btn.configure(state="disabled")
        self.pause_btn.configure(state="normal")
        self.progress_var.set(0)

        threading.Thread(target=self._worker, args=(url,), daemon=True).start()

    def _worker(self, url: str) -> None:
        slug = safe_slug(self.name_var.get())
        work_dir = Path(self.dir_var.get()) / slug
        fmt = self.format_var.get()
        quality = int(self.quality_var.get())
        ext = "mkv" if fmt == "mkv-copy" else "mp4"
        out_file = Path(self.dir_var.get()) / f"{slug}_{quality}p.{ext}"

        headers: Dict[str, str] = {}
        if self.referer_var.get().strip():
            headers["Referer"] = self.referer_var.get().strip()
        if self.token_var.get().strip():
            headers["Authorization"] = f"Bearer {self.token_var.get().strip()}"

        def progress(done: int, total: int, msg: str) -> None:
            pct = (done / max(1, total)) * 100.0
            self.root.after(0, lambda p=pct, m=msg: (self.progress_var.set(p), self.status_var.set(m)))
            self._append_log(msg)

        try:
            self._append_log(f"Checkpoint dir: {work_dir}")
            local_m3u8 = download_hls_resumable(
                playlist_url=url,
                work_dir=work_dir,
                target_height=quality,
                headers=headers or None,
                on_progress=progress,
                should_cancel=lambda: self._cancel_flag,
            )

            board_url = self.board_url_var.get().strip()
            board_m3u8: Optional[Path] = None
            if board_url.startswith(("http://", "https://")):
                self._append_log("Downloading secondary board camera view...")
                board_m3u8 = download_hls_resumable(
                    playlist_url=board_url,
                    work_dir=work_dir / "board_view",
                    target_height=quality,
                    headers=headers or None,
                    on_progress=progress,
                    should_cancel=lambda: self._cancel_flag,
                )

            if find_ffmpeg():
                self.root.after(0, lambda q=quality, e=ext.upper(), f=fmt: self.status_var.set(f"Encoding {q}p {e} ({f})..."))
                self._append_log(f"Running FFmpeg -> {out_file}")
                encode_lecture(local_m3u8, out_file, fmt, quality, board_m3u8)
                self.root.after(0, lambda o=out_file: self.status_var.set(f"Done! Saved: {o}"))
                self._append_log(f"SUCCESS: {out_file}")
            else:
                self.root.after(
                    0, lambda n=out_file.name: self.status_var.set(f"Segments saved! Install FFmpeg to encode {n}")
                )
                self._append_log("Segments ready at local_playlist.m3u8 (install FFmpeg to finish encoding).")
        except InterruptedError as exc:
            err_msg = str(exc)
            self.root.after(0, lambda m=err_msg: self.status_var.set(m))
            self._append_log(err_msg)
        except Exception as exc:
            err_msg = str(exc)
            self.root.after(0, lambda m=err_msg: self.status_var.set(f"Error: {m}"))
            self._append_log(f"ERROR: {err_msg}")
        finally:
            self.root.after(
                0,
                lambda: (
                    self.start_btn.configure(state="normal"),
                    self.resume_btn.configure(state="normal"),
                    self.pause_btn.configure(state="disabled"),
                ),
            )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="imaprtusd dd downlaoder (Python CLI/GUI)")
    parser.add_argument("--url", help="Primary HLS .m3u8 URL (if omitted, launches desktop GUI)")
    parser.add_argument("--board-url", help="Optional secondary board/flipped camera .m3u8 URL")
    parser.add_argument("--name", default="lecture_01", help="Lecture filename slug")
    parser.add_argument("--quality", type=int, choices=[360, 720, 1080], default=1080)
    parser.add_argument("--format", choices=["mp4-hevc", "mp4-h264", "mkv-copy"], default="mp4-hevc")
    parser.add_argument("--work-dir", help="Checkpoint/segment folder for resuming half-failed downloads")
    parser.add_argument("--output", help="Final output .mp4/.mkv path")
    parser.add_argument("--srt", help="Optional classroom chat .srt subtitle file to embed")
    parser.add_argument("--referer", default="", help="Optional Referer HTTP header")
    parser.add_argument("--user-agent", default="", help="Optional User-Agent HTTP header")
    parser.add_argument("--token", default="", help="Optional Bearer auth token")
    parser.add_argument("--no-encode", action="store_true", help="Only download/resume segments without running FFmpeg")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.url:
        return run_cli(args)

    root = tk.Tk()
    DesktopApp(root)
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

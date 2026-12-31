"""
imaprtusd dd downlaoder — Python Desktop Companion (EXE-ready).

Inspired by paljsingh/impartus-downloader (GPL-3.0).
Supports:
- Double-click Desktop GUI (Tkinter — built into Python, compiles cleanly to Windows .exe)
- CLI mode for automation or resuming interrupted segment downloads
- 1080p Full HD compact MP4 output (H.265/HEVC CRF 27, H.264 CRF 26, or MKV stream copy)
- Checkpoint-traced resumable HLS segment downloads with AES-128 RFC 8216 IV support
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import Dict, Optional

from downloader import download_hls_resumable, safe_slug
from encoder import build_ffmpeg_args, encode_lecture, find_ffmpeg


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
        self.root.geometry("680x540")
        self.root.minsize(600, 480)
        self._cancel_flag = False

        self.url_var = tk.StringVar()
        self.board_url_var = tk.StringVar()
        self.name_var = tk.StringVar(value="lecture_01")
        self.dir_var = tk.StringVar(value=str(Path.home() / "Downloads" / "imaprtusd_lectures"))
        self.referer_var = tk.StringVar()
        self.token_var = tk.StringVar()
        self.quality_var = tk.IntVar(value=1080)
        self.format_var = tk.StringVar(value="mp4-hevc")
        self.status_var = tk.StringVar(value="Ready — paste an authorized .m3u8 URL to download or resume.")
        self.progress_var = tk.DoubleVar(value=0.0)

        self._build_ui()

    def _build_ui(self) -> None:
        pad = {"padx": 12, "pady": 5}
        frame = ttk.Frame(self.root, padding=14)
        frame.pack(fill="both", expand=True)

        ttk.Label(frame, text="imaprtusd dd downlaoder", font=("Segoe UI", 15, "bold")).pack(anchor="w")
        ffmpeg_note = "FFmpeg detected" if find_ffmpeg() else "FFmpeg not found in PATH (needed to encode .mp4)"
        ttk.Label(
            frame,
            text=f"Resumable HLS lecture downloader · Default 1080p compact MP4 · {ffmpeg_note}",
            foreground="#475569",
        ).pack(anchor="w", pady=(0, 10))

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
        row(4, "Auth Token (opt):", self.token_var, show="*")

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
        self.pause_btn = ttk.Button(btns, text="Pause & Save Checkpoint", command=self._pause, state="disabled")
        self.pause_btn.pack(side="left", padx=8)

        ttk.Progressbar(frame, variable=self.progress_var, maximum=100).pack(fill="x", pady=(12, 4))
        ttk.Label(frame, textvariable=self.status_var, wraplength=630).pack(anchor="w")

        self.log_box = tk.Text(frame, height=9, state="disabled", wrap="word", font=("Consolas", 9))
        self.log_box.pack(fill="both", expand=True, pady=(8, 0))
        _ = pad

    def _pick_dir(self) -> None:
        chosen = filedialog.askdirectory(initialdir=self.dir_var.get())
        if chosen:
            self.dir_var.set(chosen)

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

        self._cancel_flag = False
        self.start_btn.configure(state="disabled")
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
            self.root.after(0, lambda: (self.progress_var.set(pct), self.status_var.set(msg)))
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
                self.root.after(0, lambda: self.status_var.set(f"Encoding {quality}p {ext.upper()} ({fmt})..."))
                self._append_log(f"Running FFmpeg -> {out_file}")
                encode_lecture(local_m3u8, out_file, fmt, quality, board_m3u8)
                self.root.after(0, lambda: self.status_var.set(f"Done! Saved: {out_file}"))
                self._append_log(f"SUCCESS: {out_file}")
            else:
                self.root.after(0, lambda: self.status_var.set(f"Segments saved! Install FFmpeg to encode {out_file.name}"))
                self._append_log("Segments ready at local_playlist.m3u8 (FFmpeg not found in PATH).")
        except InterruptedError as exc:
            self.root.after(0, lambda: self.status_var.set(str(exc)))
            self._append_log(str(exc))
        except Exception as exc:
            self.root.after(0, lambda: self.status_var.set(f"Error: {exc}"))
            self._append_log(f"ERROR: {exc}")
        finally:
            self.root.after(
                0,
                lambda: (self.start_btn.configure(state="normal"), self.pause_btn.configure(state="disabled")),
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

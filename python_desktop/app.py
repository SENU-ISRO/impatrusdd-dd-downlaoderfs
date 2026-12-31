"""
imaprtusd dd downlaoder — Python Desktop Companion (EXE-ready).

Inspired by paljsingh/impartus-downloader (GPL-3.0).
Features:
- Built-in College Impartus Login (defaults to https://a.impartus.com) with ID/password or SSO Bearer token
- Browse subscribed courses, full course details, lecture videos, and Backpack notes/slides
- One-click download of lecture videos (1080p compact MP4 default), chat captions (.srt), and Backpack PDFs/slides
- Easy resumable HLS downloading & "Resume Existing Folder" recovery from checkpoint.json
- Saved non-secret preferences (~/.imaprtusd_downloader/config.json) — NEVER saves passwords or tokens
- CLI mode for automation and batch listing
"""

from __future__ import annotations

import argparse
import getpass
import json
from pathlib import Path
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import Any, Dict, List, Optional

from downloader import download_hls_resumable, safe_slug
from encoder import build_ffmpeg_args, encode_lecture, export_chat_srt, find_ffmpeg
from impartus_client import DEFAULT_IMPARTUS_URL, ImpartusClient, validate_base_url

CONFIG_PATH = Path.home() / ".imaprtusd_downloader" / "config.json"


def load_user_config() -> Dict[str, Any]:
    try:
        if CONFIG_PATH.exists():
            data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def save_user_config(data: Dict[str, Any]) -> None:
    """Persist safe non-secret preferences only (NEVER saves passwords or tokens)."""
    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        safe = {
            "base_url": str(data.get("base_url", DEFAULT_IMPARTUS_URL)),
            "username": str(data.get("username", "")),
            "output_dir": str(data.get("output_dir", "")),
            "referer": str(data.get("referer", "")),
            "quality": int(data.get("quality", 1080)),
            "format": str(data.get("format", "mp4-hevc")),
        }
        CONFIG_PATH.write_text(json.dumps(safe, indent=2), encoding="utf-8")
    except Exception:
        pass


def run_cli(args: argparse.Namespace) -> int:
    # Account browsing / Backpack CLI mode (inspired by paljsingh/impartus-downloader)
    if args.list_courses or args.course_id:
        client = ImpartusClient(base_url=args.impartus_url, auth_token=args.token or "", referer=args.referer or "")
        if not args.token:
            user = args.username or input(f"Impartus Login ID for {client.base_url}: ").strip()
            pwd = getpass.getpass("Password (hidden, never saved): ")
            profile = client.login(user, pwd)
            print(f"Signed in as: {profile['display_name']} ({profile['base_url']})")

        subjects = client.fetch_subjects()
        if args.list_courses or not args.course_id:
            print(f"\nSubscribed Courses ({len(subjects)}):")
            for s in subjects:
                print(
                    f"  [{s['subject_id']}] {s['code']} — {s['name']} | "
                    f"Prof: {s['professor']} | Term: {s['session_name']} | Videos: {s['video_count']}"
                )
            if not args.course_id:
                return 0

        target = next((s for s in subjects if s["subject_id"] == str(args.course_id) or s["code"] == str(args.course_id)), None)
        sid = target["subject_id"] if target else str(args.course_id)
        sess_id = target["session_id"] if target else ""
        course_label = f"{target['code']} — {target['name']}" if target else sid

        lectures = client.fetch_lectures(sid, sess_id)
        print(f"\nLectures for {course_label} ({len(lectures)}):")
        for lec in lectures:
            print(
                f"  #{lec['seq']} [ttid={lec['ttid']}] {lec['title']} | "
                f"{lec['date']} | {lec['duration']} | Views: {lec['views']} | Slides: {'Yes' if lec['has_slides'] else 'No'}"
            )

        notes = client.fetch_backpack_notes(sid, sess_id)
        print(f"\nBackpack Notes / Slides ({len(notes)}):")
        for note in notes:
            print(f"  [{note['type']}] {note['title']} ({note['filename']}) — {note['date']}")

        if args.download_backpack and notes:
            out_dir = Path(args.work_dir or f"./downloads/{safe_slug(course_label)}/backpack")
            for note in notes:
                if note.get("url"):
                    saved = client.download_backpack_file(note, out_dir, on_progress=print)
                    print("Saved:", saved)
        return 0

    # Direct HLS URL download / resume CLI mode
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
        self.root.title("imaprtusd dd downlaoder — a.impartus.com & 1080p Compact MP4")
        self.root.geometry("980x700")
        self.root.minsize(820, 580)
        self._cancel_flag = False

        cfg = load_user_config()
        default_dir = cfg.get("output_dir") or str(Path.home() / "Downloads" / "imaprtusd_lectures")
        default_url = cfg.get("base_url") or DEFAULT_IMPARTUS_URL

        self.client = ImpartusClient(base_url=default_url)
        self.subjects: List[Dict[str, Any]] = []
        self.lectures: List[Dict[str, Any]] = []
        self.notes: List[Dict[str, Any]] = []
        self.selected_subject: Optional[Dict[str, Any]] = None
        self.selected_lecture: Optional[Dict[str, Any]] = None
        self.selected_note: Optional[Dict[str, Any]] = None

        # Account / Login state (password is NEVER persisted)
        self.base_url_var = tk.StringVar(value=default_url)
        self.username_var = tk.StringVar(value=cfg.get("username", ""))
        self.password_var = tk.StringVar()
        self.sso_token_var = tk.StringVar()
        self.auth_status_var = tk.StringVar(value="Not signed in — enter your college ID/password or SSO token.")

        # Downloader state
        self.url_var = tk.StringVar()
        self.board_url_var = tk.StringVar()
        self.name_var = tk.StringVar(value="lecture_01")
        self.dir_var = tk.StringVar(value=default_dir)
        self.referer_var = tk.StringVar(value=cfg.get("referer", f"{default_url}/"))
        self.token_var = tk.StringVar()
        self.quality_var = tk.IntVar(value=int(cfg.get("quality", 1080)))
        self.format_var = tk.StringVar(value=str(cfg.get("format", "mp4-hevc")))
        self.status_var = tk.StringVar(
            value="Ready — sign in on the first tab, paste an .m3u8 URL, or resume an existing folder."
        )
        self.progress_var = tk.DoubleVar(value=0.0)

        self._build_ui()

    def _build_ui(self) -> None:
        outer = ttk.Frame(self.root, padding=10)
        outer.pack(fill="both", expand=True)

        # Header
        header = ttk.Frame(outer)
        header.pack(fill="x", pady=(0, 8))
        title_box = ttk.Frame(header)
        title_box.pack(side="left", fill="x", expand=True)
        ttk.Label(title_box, text="imaprtusd dd downlaoder", font=("Segoe UI", 15, "bold")).pack(anchor="w")

        has_ffmpeg = find_ffmpeg() is not None
        ffmpeg_note = "FFmpeg ready" if has_ffmpeg else "FFmpeg not found (required for .mp4 compression)"
        ttk.Label(
            title_box,
            text=f"College Impartus Browser (a.impartus.com) · Default 1080p compact MP4 · {ffmpeg_note}",
            foreground="#0D9488" if has_ffmpeg else "#B45309",
        ).pack(anchor="w")

        if not has_ffmpeg:
            ttk.Button(header, text="How to Setup FFmpeg", command=self._show_ffmpeg_help).pack(side="right", padx=(8, 0))

        # Main tabs
        self.notebook = ttk.Notebook(outer)
        self.notebook.pack(fill="both", expand=True)

        self.portal_tab = ttk.Frame(self.notebook, padding=10)
        self.download_tab = ttk.Frame(self.notebook, padding=10)
        self.notebook.add(self.portal_tab, text="  College Login & Courses  ")
        self.notebook.add(self.download_tab, text="  Downloader & Resume  ")

        self._build_portal_tab(self.portal_tab)
        self._build_download_tab(self.download_tab)

    # ------------------------------------------------------------------
    # Tab 1: College Login, Subscribed Courses, Lectures, Backpack Notes
    # ------------------------------------------------------------------
    def _build_portal_tab(self, parent: ttk.Frame) -> None:
        login_box = ttk.LabelFrame(parent, text="Impartus Login (password is kept in memory only, never saved)", padding=10)
        login_box.pack(fill="x", pady=(0, 8))
        for col in (1, 3):
            login_box.columnconfigure(col, weight=1)

        ttk.Label(login_box, text="Portal URL:").grid(row=0, column=0, sticky="w", padx=(0, 6), pady=3)
        ttk.Entry(login_box, textvariable=self.base_url_var).grid(row=0, column=1, sticky="ew", padx=(0, 12), pady=3)
        ttk.Label(login_box, text="Login ID / Email:").grid(row=0, column=2, sticky="w", padx=(0, 6), pady=3)
        ttk.Entry(login_box, textvariable=self.username_var).grid(row=0, column=3, sticky="ew", pady=3)

        ttk.Label(login_box, text="Password:").grid(row=1, column=0, sticky="w", padx=(0, 6), pady=3)
        pwd_entry = ttk.Entry(login_box, textvariable=self.password_var, show="*")
        pwd_entry.grid(row=1, column=1, sticky="ew", padx=(0, 12), pady=3)
        pwd_entry.bind("<Return>", lambda _e: self._login_with_password())

        ttk.Label(login_box, text="Or SSO Token:").grid(row=1, column=2, sticky="w", padx=(0, 6), pady=3)
        ttk.Entry(login_box, textvariable=self.sso_token_var, show="*").grid(row=1, column=3, sticky="ew", pady=3)

        btn_row = ttk.Frame(login_box)
        btn_row.grid(row=2, column=0, columnspan=4, sticky="ew", pady=(6, 0))
        self.login_btn = ttk.Button(btn_row, text="Sign In & Load Courses", command=self._login_with_password)
        self.login_btn.pack(side="left")
        self.token_btn = ttk.Button(btn_row, text="Use SSO Token", command=self._login_with_token)
        self.token_btn.pack(side="left", padx=6)
        self.refresh_btn = ttk.Button(btn_row, text="Refresh Courses", command=self._load_courses, state="disabled")
        self.refresh_btn.pack(side="left", padx=6)
        self.logout_btn = ttk.Button(btn_row, text="Log Out", command=self._logout, state="disabled")
        self.logout_btn.pack(side="left", padx=6)
        ttk.Label(btn_row, textvariable=self.auth_status_var, foreground="#0F766E").pack(side="left", padx=(12, 0))

        # Main split view: Subscribed Courses | Course Lectures / Backpack / Details
        panes = ttk.PanedWindow(parent, orient="horizontal")
        panes.pack(fill="both", expand=True)

        # Left pane: Subscribed Courses
        left = ttk.LabelFrame(panes, text="Subscribed Courses", padding=6)
        panes.add(left, weight=2)

        course_cols = ("code", "name", "professor", "videos")
        self.course_tree = ttk.Treeview(left, columns=course_cols, show="headings", selectmode="browse")
        self.course_tree.heading("code", text="Code")
        self.course_tree.heading("name", text="Course Name")
        self.course_tree.heading("professor", text="Professor")
        self.course_tree.heading("videos", text="Videos")
        self.course_tree.column("code", width=78, anchor="w")
        self.course_tree.column("name", width=190, anchor="w")
        self.course_tree.column("professor", width=110, anchor="w")
        self.course_tree.column("videos", width=54, anchor="center")

        c_scroll = ttk.Scrollbar(left, orient="vertical", command=self.course_tree.yview)
        self.course_tree.configure(yscrollcommand=c_scroll.set)
        self.course_tree.pack(side="left", fill="both", expand=True)
        c_scroll.pack(side="right", fill="y")
        self.course_tree.bind("<<TreeviewSelect>>", self._on_course_selected)

        # Right pane: Details notebook
        right = ttk.Frame(panes)
        panes.add(right, weight=3)

        self.course_tabs = ttk.Notebook(right)
        self.course_tabs.pack(fill="both", expand=True)

        lectures_frame = ttk.Frame(self.course_tabs, padding=6)
        notes_frame = ttk.Frame(self.course_tabs, padding=6)
        details_frame = ttk.Frame(self.course_tabs, padding=8)
        self.course_tabs.add(lectures_frame, text="Lectures & Videos")
        self.course_tabs.add(notes_frame, text="Backpack Notes / Slides")
        self.course_tabs.add(details_frame, text="Course Details")

        # Lectures tab
        lec_cols = ("seq", "title", "date", "duration", "views", "slides")
        self.lecture_tree = ttk.Treeview(lectures_frame, columns=lec_cols, show="headings", selectmode="browse")
        self.lecture_tree.heading("seq", text="#")
        self.lecture_tree.heading("title", text="Lecture Title")
        self.lecture_tree.heading("date", text="Date")
        self.lecture_tree.heading("duration", text="Duration")
        self.lecture_tree.heading("views", text="Views")
        self.lecture_tree.heading("slides", text="Slides")
        self.lecture_tree.column("seq", width=36, anchor="center")
        self.lecture_tree.column("title", width=220, anchor="w")
        self.lecture_tree.column("date", width=86, anchor="center")
        self.lecture_tree.column("duration", width=70, anchor="center")
        self.lecture_tree.column("views", width=46, anchor="center")
        self.lecture_tree.column("slides", width=52, anchor="center")

        l_scroll = ttk.Scrollbar(lectures_frame, orient="vertical", command=self.lecture_tree.yview)
        self.lecture_tree.configure(yscrollcommand=l_scroll.set)
        self.lecture_tree.pack(fill="both", expand=True, side="top")
        l_scroll.place(relx=1.0, rely=0.0, relheight=0.88, anchor="ne")
        self.lecture_tree.bind("<<TreeviewSelect>>", self._on_lecture_selected)

        lec_btns = ttk.Frame(lectures_frame)
        lec_btns.pack(fill="x", pady=(6, 0))
        ttk.Button(lec_btns, text="Download Video (1080p MP4)", command=self._download_selected_lecture).pack(side="left")
        ttk.Button(lec_btns, text="Save Chat (.srt)", command=self._download_selected_chat).pack(side="left", padx=6)
        ttk.Button(lec_btns, text="Send URL to Downloader", command=self._load_lecture_into_downloader).pack(side="left")

        # Backpack Notes tab
        note_cols = ("type", "title", "filename", "date")
        self.note_tree = ttk.Treeview(notes_frame, columns=note_cols, show="headings", selectmode="browse")
        self.note_tree.heading("type", text="Type")
        self.note_tree.heading("title", text="Note / Slide Title")
        self.note_tree.heading("filename", text="File Name")
        self.note_tree.heading("date", text="Date")
        self.note_tree.column("type", width=62, anchor="center")
        self.note_tree.column("title", width=210, anchor="w")
        self.note_tree.column("filename", width=160, anchor="w")
        self.note_tree.column("date", width=86, anchor="center")

        n_scroll = ttk.Scrollbar(notes_frame, orient="vertical", command=self.note_tree.yview)
        self.note_tree.configure(yscrollcommand=n_scroll.set)
        self.note_tree.pack(fill="both", expand=True, side="top")
        n_scroll.place(relx=1.0, rely=0.0, relheight=0.88, anchor="ne")
        self.note_tree.bind("<<TreeviewSelect>>", self._on_note_selected)

        note_btns = ttk.Frame(notes_frame)
        note_btns.pack(fill="x", pady=(6, 0))
        ttk.Button(note_btns, text="Download Selected Note", command=self._download_selected_note).pack(side="left")
        ttk.Button(note_btns, text="Download All Course Notes", command=self._download_all_notes).pack(side="left", padx=6)

        # Details tab
        self.details_text = tk.Text(details_frame, wrap="word", state="disabled", font=("Segoe UI", 9))
        self.details_text.pack(fill="both", expand=True)
        self._set_details_text(
            "Sign in with your college Impartus account (default: https://a.impartus.com).\n\n"
            "• Click any subscribed course on the left to load its lectures, Backpack notes, and metadata.\n"
            "• If your college uses Google/Microsoft SSO login, paste your browser Bearer token instead of a password.\n"
            "• Passwords and tokens stay strictly in memory for this session and are never written to disk."
        )

    # ------------------------------------------------------------------
    # Tab 2: Downloader & Resumable Checkpoint Engine
    # ------------------------------------------------------------------
    def _build_download_tab(self, parent: ttk.Frame) -> None:
        grid = ttk.Frame(parent)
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

        opts = ttk.Frame(parent)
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

        btns = ttk.Frame(parent)
        btns.pack(fill="x", pady=4)
        self.start_btn = ttk.Button(btns, text="Download / Resume", command=self._start_download)
        self.start_btn.pack(side="left")
        self.resume_btn = ttk.Button(btns, text="Resume Existing Folder", command=self._pick_resume_folder)
        self.resume_btn.pack(side="left", padx=8)
        self.pause_btn = ttk.Button(btns, text="Pause & Save Checkpoint", command=self._pause, state="disabled")
        self.pause_btn.pack(side="left")

        ttk.Progressbar(parent, variable=self.progress_var, maximum=100).pack(fill="x", pady=(12, 4))
        ttk.Label(parent, textvariable=self.status_var, wraplength=900).pack(anchor="w")

        self.log_box = tk.Text(parent, height=14, state="disabled", wrap="word", font=("Consolas", 9))
        self.log_box.pack(fill="both", expand=True, pady=(8, 0))

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------
    def _persist_safe_prefs(self) -> None:
        save_user_config(
            {
                "base_url": self.base_url_var.get().strip() or DEFAULT_IMPARTUS_URL,
                "username": self.username_var.get().strip(),
                "output_dir": self.dir_var.get().strip(),
                "referer": self.referer_var.get().strip(),
                "quality": int(self.quality_var.get()),
                "format": self.format_var.get(),
            }
        )

    def _set_details_text(self, text: str) -> None:
        self.details_text.configure(state="normal")
        self.details_text.delete("1.0", "end")
        self.details_text.insert("1.0", text)
        self.details_text.configure(state="disabled")

    def _append_log(self, line: str) -> None:
        def update(msg: str = line) -> None:
            self.log_box.configure(state="normal")
            self.log_box.insert("end", msg + "\n")
            self.log_box.see("end")
            self.log_box.configure(state="disabled")

        self.root.after(0, update)

    def _set_auth_ui(self, signed_in: bool, message: str) -> None:
        self.auth_status_var.set(message)
        self.refresh_btn.configure(state="normal" if signed_in else "disabled")
        self.logout_btn.configure(state="normal" if signed_in else "disabled")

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

    # ------------------------------------------------------------------
    # Authentication & Portal Browsing
    # ------------------------------------------------------------------
    def _login_with_password(self) -> None:
        try:
            base_url = validate_base_url(self.base_url_var.get())
        except ValueError as exc:
            messagebox.showwarning("Invalid Portal URL", str(exc))
            return

        user = self.username_var.get().strip()
        pwd = self.password_var.get()
        if not user or not pwd:
            messagebox.showwarning("Missing Credentials", "Enter your college Impartus login ID/email and password.")
            return

        self.base_url_var.set(base_url)
        self.referer_var.set(f"{base_url}/")
        self._persist_safe_prefs()
        self.login_btn.configure(state="disabled")
        self.auth_status_var.set(f"Signing in to {base_url}...")

        def worker() -> None:
            try:
                self.client.set_base_url(base_url)
                profile = self.client.login(user, pwd)
                subjects = self.client.fetch_subjects()

                def on_ok(p: Dict[str, Any] = profile, s: List[Dict[str, Any]] = subjects) -> None:
                    self.password_var.set("")  # clear password from input immediately
                    if self.client.token:
                        self.token_var.set(self.client.token)
                    self._set_auth_ui(True, f"Signed in as {p['display_name']} · {len(s)} course(s)")
                    self._populate_courses(s)
                    self._append_log(f"Signed in to {base_url} as {p['display_name']}; loaded {len(s)} courses.")

                self.root.after(0, on_ok)
            except Exception as exc:
                err_msg = str(exc)
                self.root.after(
                    0,
                    lambda m=err_msg: (
                        self._set_auth_ui(False, "Sign in failed."),
                        messagebox.showerror("Impartus Sign-In Error", m),
                    ),
                )
            finally:
                self.root.after(0, lambda: self.login_btn.configure(state="normal"))

        threading.Thread(target=worker, daemon=True).start()

    def _login_with_token(self) -> None:
        try:
            base_url = validate_base_url(self.base_url_var.get())
        except ValueError as exc:
            messagebox.showwarning("Invalid Portal URL", str(exc))
            return

        token = self.sso_token_var.get().strip()
        if not token:
            messagebox.showwarning("Missing Token", "Paste your Bearer token from your logged-in Impartus browser session.")
            return

        self.client.set_base_url(base_url)
        self.client.set_token(token, label="SSO Token Session")
        self.token_var.set(self.client.token)
        self.referer_var.set(f"{base_url}/")
        self._persist_safe_prefs()
        self._set_auth_ui(True, "Token active — loading courses...")
        self._load_courses()

    def _logout(self) -> None:
        self.client.logout()
        self.password_var.set("")
        self.sso_token_var.set("")
        self.token_var.set("")
        self.subjects = []
        self.lectures = []
        self.notes = []
        self.selected_subject = None
        self.selected_lecture = None
        self.selected_note = None
        for tree in (self.course_tree, self.lecture_tree, self.note_tree):
            for iid in tree.get_children():
                tree.delete(iid)
        self._set_auth_ui(False, "Signed out — session token and cookies cleared.")
        self._set_details_text("Signed out. Sign in again to browse your subscribed courses and Backpack notes.")

    def _load_courses(self) -> None:
        self.auth_status_var.set("Loading subscribed courses...")

        def worker() -> None:
            try:
                subjects = self.client.fetch_subjects()
                self.root.after(
                    0,
                    lambda s=subjects: (
                        self._populate_courses(s),
                        self._set_auth_ui(True, f"Signed in as {self.client.user_label} · {len(s)} course(s)"),
                    ),
                )
            except Exception as exc:
                err_msg = str(exc)
                self.root.after(
                    0,
                    lambda m=err_msg: (
                        self.auth_status_var.set("Failed to load courses."),
                        messagebox.showerror("Courses Error", m),
                    ),
                )

        threading.Thread(target=worker, daemon=True).start()

    def _populate_courses(self, subjects: List[Dict[str, Any]]) -> None:
        self.subjects = subjects
        for iid in self.course_tree.get_children():
            self.course_tree.delete(iid)
        for idx, subj in enumerate(subjects):
            self.course_tree.insert(
                "",
                "end",
                iid=str(idx),
                values=(subj["code"], subj["name"], subj["professor"], subj["video_count"]),
            )
        if not subjects:
            self._set_details_text("No subscribed courses were returned by the portal for this account.")

    def _on_course_selected(self, _event: Any) -> None:
        sel = self.course_tree.selection()
        if not sel:
            return
        idx = int(sel[0])
        subj = self.subjects[idx]
        self.selected_subject = subj
        self.selected_lecture = None
        self.selected_note = None
        self._set_details_text(
            f"Loading lectures and Backpack notes for:\n{subj['code']} — {subj['name']} ..."
        )

        def worker(s: Dict[str, Any] = subj) -> None:
            lecs: List[Dict[str, Any]] = []
            notes: List[Dict[str, Any]] = []
            lec_err = ""
            try:
                lecs = self.client.fetch_lectures(s["subject_id"], s["session_id"])
            except Exception as exc:
                lec_err = str(exc)
            try:
                notes = self.client.fetch_backpack_notes(s["subject_id"], s["session_id"])
            except Exception:
                notes = []

            def on_done(
                subj_item: Dict[str, Any] = s,
                l_items: List[Dict[str, Any]] = lecs,
                n_items: List[Dict[str, Any]] = notes,
                err: str = lec_err,
            ) -> None:
                self._populate_lectures(l_items)
                self._populate_notes(n_items)
                lines = [
                    f"Course Code:  {subj_item['code']}",
                    f"Course Name:  {subj_item['name']}",
                    f"Professor:    {subj_item['professor']}",
                    f"Session/Term: {subj_item['session_name']}",
                    f"Subject ID:   {subj_item['subject_id']}",
                    f"Lectures:     {len(l_items)}",
                    f"Backpack:     {len(n_items)} file(s)",
                ]
                if err:
                    lines.extend(["", f"Note while loading lectures: {err}"])
                self._set_details_text("\n".join(lines))

            self.root.after(0, on_done)

        threading.Thread(target=worker, daemon=True).start()

    def _populate_lectures(self, lectures: List[Dict[str, Any]]) -> None:
        self.lectures = lectures
        for iid in self.lecture_tree.get_children():
            self.lecture_tree.delete(iid)
        for idx, lec in enumerate(lectures):
            self.lecture_tree.insert(
                "",
                "end",
                iid=str(idx),
                values=(
                    lec["seq"],
                    lec["title"],
                    lec["date"],
                    lec["duration"],
                    lec["views"],
                    "Yes" if lec["has_slides"] else "No",
                ),
            )

    def _populate_notes(self, notes: List[Dict[str, Any]]) -> None:
        self.notes = notes
        for iid in self.note_tree.get_children():
            self.note_tree.delete(iid)
        for idx, note in enumerate(notes):
            self.note_tree.insert(
                "",
                "end",
                iid=str(idx),
                values=(note["type"], note["title"], note["filename"], note["date"]),
            )

    def _on_lecture_selected(self, _event: Any) -> None:
        sel = self.lecture_tree.selection()
        if not sel or not self.selected_subject:
            return
        lec = self.lectures[int(sel[0])]
        self.selected_lecture = lec
        s = self.selected_subject
        lines = [
            f"Course:       {s['code']} — {s['name']}",
            f"Professor:    {lec['professor'] if lec['professor'] != '—' else s['professor']}",
            "",
            f"Lecture #{lec['seq']}: {lec['title']}",
            f"TTID:         {lec['ttid']}",
            f"Date:         {lec['date']}",
            f"Duration:     {lec['duration']}",
            f"Camera Views: {lec['views']}",
            f"Slides:       {'Yes (' + str(lec['slide_count']) + ')' if lec['has_slides'] else 'No'}",
            f"Chat Count:   {lec['chat_count']}",
        ]
        if lec.get("description"):
            lines.extend(["", "Description:", lec["description"]])
        self._set_details_text("\n".join(lines))

    def _on_note_selected(self, _event: Any) -> None:
        sel = self.note_tree.selection()
        if not sel:
            return
        self.selected_note = self.notes[int(sel[0])]

    def _resolve_and_load_lecture(self, start_immediately: bool) -> None:
        if not self.selected_lecture or not self.selected_subject:
            messagebox.showinfo("Select a Lecture", "Choose a course and click a lecture row first.")
            return
        lec = self.selected_lecture
        subj = self.selected_subject
        ttid = lec.get("ttid", "")
        if not ttid:
            messagebox.showwarning("Missing Lecture ID", "This lecture does not include a valid stream ID (ttid).")
            return

        self.status_var.set(f"Resolving stream URL for '{lec['title']}'...")
        self.notebook.select(self.download_tab)

        def worker() -> None:
            try:
                streams = self.client.fetch_stream_urls(ttid)
                primary = streams.get("master_m3u8") or ""
                board = streams.get("board_m3u8") or ""
                slug = safe_slug(f"{subj['code']}_{lec['seq']}_{lec['title']}")

                def on_ready(p: str = primary, b: str = board, name: str = slug) -> None:
                    self.name_var.set(name)
                    self.url_var.set(p)
                    self.board_url_var.set(b)
                    self.referer_var.set(self.client.referer)
                    if self.client.token:
                        self.token_var.set(self.client.token)
                    self._append_log(f"Loaded lecture '{lec['title']}' (ttid={ttid})")
                    if start_immediately:
                        self._start_download(use_portal_session=True)
                    else:
                        self.status_var.set(f"Loaded stream URL for '{lec['title']}'. Click 'Download / Resume'.")

                self.root.after(0, on_ready)
            except Exception as exc:
                err_msg = str(exc)
                self.root.after(
                    0,
                    lambda m=err_msg: (
                        self.status_var.set(f"Stream lookup failed: {m}"),
                        self._append_log(f"ERROR: {m}"),
                        messagebox.showerror("Stream Lookup Failed", m),
                    ),
                )

        threading.Thread(target=worker, daemon=True).start()

    def _download_selected_lecture(self) -> None:
        self._resolve_and_load_lecture(start_immediately=True)

    def _load_lecture_into_downloader(self) -> None:
        self._resolve_and_load_lecture(start_immediately=False)

    def _download_selected_chat(self) -> None:
        if not self.selected_lecture or not self.selected_subject:
            messagebox.showinfo("Select a Lecture", "Choose a lecture first to export its chat captions (.srt).")
            return
        lec = self.selected_lecture
        subj = self.selected_subject
        out_dir = Path(self.dir_var.get()) / safe_slug(subj["code"])
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"{safe_slug(lec['title'])}.srt"

        def worker() -> None:
            try:
                messages = self.client.fetch_lecture_chat(lec["ttid"])
                if not messages:
                    self.root.after(
                        0,
                        lambda: messagebox.showinfo("No Chat Found", "No timestamped chat messages were found for this lecture."),
                    )
                    return
                export_chat_srt(messages, out_path)
                self._append_log(f"Saved chat captions ({len(messages)} lines): {out_path}")
                self.root.after(
                    0,
                    lambda p=out_path, c=len(messages): messagebox.showinfo(
                        "Chat Exported", f"Saved {c} chat captions to:\n{p}"
                    ),
                )
            except Exception as exc:
                err_msg = str(exc)
                self.root.after(0, lambda m=err_msg: messagebox.showerror("Chat Export Error", m))

        threading.Thread(target=worker, daemon=True).start()

    def _download_notes_list(self, notes: List[Dict[str, Any]]) -> None:
        if not self.selected_subject or not notes:
            messagebox.showinfo("No Notes", "No Backpack notes or slides available to download.")
            return
        subj = self.selected_subject
        dest_dir = Path(self.dir_var.get()) / safe_slug(subj["code"]) / "backpack_notes"
        self.notebook.select(self.download_tab)
        self.status_var.set(f"Downloading {len(notes)} Backpack file(s)...")

        def worker() -> None:
            saved_count = 0
            failed: List[str] = []
            for note in notes:
                try:
                    self.client.download_backpack_file(note, dest_dir, on_progress=self._append_log)
                    saved_count += 1
                except Exception as exc:
                    failed.append(f"{note.get('title', 'note')}: {exc}")
                    self._append_log(f"ERROR downloading {note.get('title')}: {exc}")

            summary = f"Saved {saved_count}/{len(notes)} Backpack file(s) to {dest_dir}"
            if failed:
                summary += f" ({len(failed)} failed — see log)"
            self.root.after(
                0,
                lambda s=summary: (self.status_var.set(s), messagebox.showinfo("Backpack Download", s)),
            )

        threading.Thread(target=worker, daemon=True).start()

    def _download_selected_note(self) -> None:
        if not self.selected_note:
            messagebox.showinfo("Select a Note", "Click a Backpack note or slide deck first.")
            return
        self._download_notes_list([self.selected_note])

    def _download_all_notes(self) -> None:
        self._download_notes_list(self.notes)

    # ------------------------------------------------------------------
    # Downloader & Resume Actions
    # ------------------------------------------------------------------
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

    def _pause(self) -> None:
        self._cancel_flag = True
        self.status_var.set("Saving checkpoint after current segment...")

    def _start_download(self, use_portal_session: bool = False) -> None:
        url = self.url_var.get().strip()
        if not url.startswith(("http://", "https://")):
            messagebox.showwarning("Invalid URL", "Please enter a valid http:// or https:// .m3u8 playlist URL.")
            return

        self._persist_safe_prefs()
        self._cancel_flag = False
        self.start_btn.configure(state="disabled")
        self.resume_btn.configure(state="disabled")
        self.pause_btn.configure(state="normal")
        self.progress_var.set(0)

        active_session = self.client.session if (use_portal_session or self.client.is_authenticated) else None
        threading.Thread(target=self._worker, args=(url, active_session), daemon=True).start()

    def _worker(self, url: str, session: Optional[Any]) -> None:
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
                session=session,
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
                    session=session,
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
    parser = argparse.ArgumentParser(description="imaprtusd dd downlaoder (a.impartus.com Python CLI/GUI)")
    parser.add_argument("--impartus-url", default=DEFAULT_IMPARTUS_URL, help="Campus Impartus URL (default: https://a.impartus.com)")
    parser.add_argument("--username", default="", help="College Impartus login ID/email (password is prompted securely)")
    parser.add_argument("--list-courses", action="store_true", help="Sign in and print all subscribed courses")
    parser.add_argument("--course-id", default="", help="List lectures & Backpack notes for a course ID or code")
    parser.add_argument("--download-backpack", action="store_true", help="Download all Backpack notes for --course-id")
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
    parser.add_argument("--token", default="", help="Optional Bearer auth token (never saved to disk)")
    parser.add_argument("--no-encode", action="store_true", help="Only download/resume segments without running FFmpeg")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.url or args.list_courses or args.course_id:
        return run_cli(args)

    root = tk.Tk()
    DesktopApp(root)
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

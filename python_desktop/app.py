"""
imaprtusd dd downlaoder — Python Desktop Companion (EXE-ready).

Inspired by paljsingh/impartus-downloader (GPL-3.0).
Features:
- Built-in College Impartus Login (defaults to https://a.impartus.com) with ID/password or SSO Bearer token
- Subscribed courses browser with faculty name, course metadata, Backpack notes, and downloadable status
- Per-lecture Video icon, Play button, Pause/Resume Download button (automatically hidden once downloaded), and Show Folder button
- Organized folder saving: <Output Folder>/<Course>/<Faculty Name>/Lecture_<NN>_<Title>/<video>.mp4
- Easy resumable HLS downloading & "Resume Existing Folder" recovery from checkpoint.json
- Saved non-secret preferences (~/.imaprtusd_downloader/config.json) — NEVER saves passwords or tokens
- CLI mode for automation and batch listing
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import Any, Dict, List, Optional
import webbrowser

from downloader import build_lecture_paths, download_hls_resumable, safe_slug
from encoder import build_ffmpeg_args, encode_lecture, export_chat_srt, find_ffmpeg
from impartus_client import DEFAULT_IMPARTUS_URL, ImpartusClient, validate_base_url

CONFIG_PATH = Path.home() / ".imaprtusd_downloader" / "config.json"
KEYRING_SERVICE = "imaprtusd-dd-downlaoder"

try:
    import keyring  # type: ignore[import-not-found]
except Exception:
    keyring = None


def _vault_service(base_url: str) -> str:
    return f"{KEYRING_SERVICE}:{base_url.rstrip('/')}"


def load_saved_password(base_url: str, username: str) -> str:
    """Load encrypted password from OS Credential Manager / Keychain if available."""
    if not keyring or not username.strip():
        return ""
    try:
        val = keyring.get_password(_vault_service(base_url), username.strip())
        return str(val) if val else ""
    except Exception:
        return ""


def save_login_password(base_url: str, username: str, password: str) -> tuple[bool, str]:
    """Save password strictly in the OS encrypted keyring (never plaintext JSON)."""
    if not username.strip() or not password:
        return False, "Enter both Login ID and Password before saving."
    if not keyring:
        return (
            False,
            "Install the 'keyring' package (pip install keyring) to store passwords safely in your OS Credential Manager / Keychain.",
        )
    try:
        keyring.set_password(_vault_service(base_url), username.strip(), password)
        return True, "Saved securely in your OS Credential Manager / Keychain."
    except Exception as exc:
        return False, f"OS credential vault unavailable: {exc}"


def delete_saved_password(base_url: str, username: str) -> bool:
    if not keyring or not username.strip():
        return False
    try:
        keyring.delete_password(_vault_service(base_url), username.strip())
        return True
    except Exception:
        return False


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
    """Persist safe non-secret preferences only (passwords live strictly in OS keyring)."""
    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        safe = {
            "base_url": str(data.get("base_url", DEFAULT_IMPARTUS_URL)),
            "username": str(data.get("username", "")) if data.get("remember_login") else "",
            "remember_login": bool(data.get("remember_login", False)),
            "output_dir": str(data.get("output_dir", "")),
            "referer": str(data.get("referer", "")),
            "quality": int(data.get("quality", 1080)),
            "format": str(data.get("format", "mp4-hevc")),
        }
        CONFIG_PATH.write_text(json.dumps(safe, indent=2), encoding="utf-8")
    except Exception:
        pass


def open_path_in_os(target: Path, select_file: bool = False) -> None:
    """Safely open a lecture folder or play a local video file without shell=True."""
    if not target.exists():
        raise FileNotFoundError(f"Path not found on disk:\n{target}")

    if sys.platform.startswith("win"):
        if select_file and target.is_file():
            subprocess.Popen(["explorer", f"/select,{str(target)}"])
        else:
            os.startfile(str(target))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        if select_file and target.is_file():
            subprocess.Popen(["open", "-R", str(target)])
        else:
            subprocess.Popen(["open", str(target)])
    else:
        open_target = target.parent if (select_file and target.is_file()) else target
        subprocess.Popen(["xdg-open", str(open_target)])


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
                    f"Faculty: {s['professor']} | Term: {s['session_name']} | Videos: {s['video_count']}"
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
            dl_flag = "Downloadable" if lec.get("downloadable", True) else f"Not Downloadable ({lec.get('download_reason')})"
            print(
                f"  #{lec['seq']} [ttid={lec['ttid']}] {lec['title']} | "
                f"Faculty: {lec['professor']} | {lec['date']} | {lec['duration']} | {dl_flag}"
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
        self.root.geometry("1080x740")
        self.root.minsize(900, 600)
        self._manual_cancel_flag = False
        self._lecture_cancel_flags: Dict[str, bool] = {}
        self._lecture_states: Dict[str, Dict[str, Any]] = {}
        self._lecture_row_widgets: Dict[str, Dict[str, Any]] = {}
        self._last_manual_output: Optional[Path] = None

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

        # Account / Login state (password saved ONLY in OS Keychain/Credential Manager when opted in)
        remember_saved = bool(cfg.get("remember_login", False))
        saved_user = str(cfg.get("username", "")) if remember_saved else ""
        saved_pwd = load_saved_password(default_url, saved_user) if (remember_saved and saved_user) else ""

        self.base_url_var = tk.StringVar(value=default_url)
        self.username_var = tk.StringVar(value=saved_user)
        self.password_var = tk.StringVar(value=saved_pwd)
        self.remember_login_var = tk.BooleanVar(value=remember_saved)
        self.sso_token_var = tk.StringVar()
        initial_auth_msg = (
            f"Saved login loaded for {saved_user} — click Sign In & Load Courses."
            if (saved_user and saved_pwd)
            else "Not signed in — enter your college ID/password or SSO token."
        )
        self.auth_status_var = tk.StringVar(value=initial_auth_msg)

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
            value="Ready — sign in to browse courses, or paste an .m3u8 URL / resume a stopped folder."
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
            text=f"College Impartus Browser (a.impartus.com) · Saves as Course / Faculty / Lecture Title · {ffmpeg_note}",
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
    # Tab 1: College Login, Subscribed Courses, Per-Lecture Video Cards
    # ------------------------------------------------------------------
    def _build_portal_tab(self, parent: ttk.Frame) -> None:
        login_box = ttk.LabelFrame(parent, text="Impartus Login (optional save uses OS Keychain / Credential Manager)", padding=10)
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

        save_row = ttk.Frame(login_box)
        save_row.grid(row=2, column=0, columnspan=4, sticky="ew", pady=(4, 0))
        ttk.Checkbutton(
            save_row,
            text="Save login ID & password securely (OS Credential Manager / Keychain)",
            variable=self.remember_login_var,
        ).pack(side="left")
        ttk.Button(save_row, text="Save Login", command=self._save_login_clicked).pack(side="left", padx=(10, 4))
        ttk.Button(save_row, text="Forget Saved Login", command=self._forget_saved_login).pack(side="left", padx=4)

        btn_row = ttk.Frame(login_box)
        btn_row.grid(row=3, column=0, columnspan=4, sticky="ew", pady=(6, 0))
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
        left = ttk.LabelFrame(panes, text="Subscribed Courses (with Faculty)", padding=6)
        panes.add(left, weight=2)

        course_cols = ("code", "name", "professor", "videos")
        self.course_tree = ttk.Treeview(left, columns=course_cols, show="headings", selectmode="browse")
        self.course_tree.heading("code", text="Code")
        self.course_tree.heading("name", text="Course Name")
        self.course_tree.heading("professor", text="Faculty Name")
        self.course_tree.heading("videos", text="Videos")
        self.course_tree.column("code", width=72, anchor="w")
        self.course_tree.column("name", width=165, anchor="w")
        self.course_tree.column("professor", width=120, anchor="w")
        self.course_tree.column("videos", width=50, anchor="center")

        c_scroll = ttk.Scrollbar(left, orient="vertical", command=self.course_tree.yview)
        self.course_tree.configure(yscrollcommand=c_scroll.set)
        self.course_tree.pack(side="left", fill="both", expand=True)
        c_scroll.pack(side="right", fill="y")
        self.course_tree.bind("<<TreeviewSelect>>", self._on_course_selected)

        # Right pane: Details notebook
        right = ttk.Frame(panes)
        panes.add(right, weight=4)

        self.course_tabs = ttk.Notebook(right)
        self.course_tabs.pack(fill="both", expand=True)

        lectures_frame = ttk.Frame(self.course_tabs, padding=6)
        notes_frame = ttk.Frame(self.course_tabs, padding=6)
        details_frame = ttk.Frame(self.course_tabs, padding=8)
        self.course_tabs.add(lectures_frame, text="Lectures & Videos")
        self.course_tabs.add(notes_frame, text="Backpack Notes / Slides")
        self.course_tabs.add(details_frame, text="Course Details")

        # Scrollable per-lecture card list with video icon, faculty, downloadable badge, Play, Pause/Resume/Hide Download, and Show Folder!
        lec_top = ttk.Frame(lectures_frame)
        lec_top.pack(fill="x", pady=(0, 6))
        self.course_header_var = tk.StringVar(value="Select a subscribed course on the left to view all lecture videos.")
        ttk.Label(lec_top, textvariable=self.course_header_var, font=("Segoe UI", 9, "bold"), foreground="#334155").pack(side="left")
        ttk.Button(lec_top, text="Open Save Folder", command=self._open_base_folder).pack(side="right")

        canvas_wrap = ttk.Frame(lectures_frame)
        canvas_wrap.pack(fill="both", expand=True)

        self.lec_canvas = tk.Canvas(canvas_wrap, highlightthickness=0, background="#F8FAFC")
        self.lec_scrollbar = ttk.Scrollbar(canvas_wrap, orient="vertical", command=self.lec_canvas.yview)
        self.lec_list_frame = ttk.Frame(self.lec_canvas)
        self.lec_list_frame.bind(
            "<Configure>",
            lambda _e: self.lec_canvas.configure(scrollregion=self.lec_canvas.bbox("all")),
        )
        self._lec_canvas_window = self.lec_canvas.create_window((0, 0), window=self.lec_list_frame, anchor="nw")
        self.lec_canvas.bind(
            "<Configure>",
            lambda e: self.lec_canvas.itemconfigure(self._lec_canvas_window, width=e.width),
        )
        self.lec_canvas.configure(yscrollcommand=self.lec_scrollbar.set)
        self.lec_canvas.pack(side="left", fill="both", expand=True)
        self.lec_scrollbar.pack(side="right", fill="y")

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
            "• Every lecture video saves neatly into:\n"
            "    <Output Folder> / <Course> / <Faculty Name> / Lecture_XX_<Title> / <video>.mp4\n"
            "• Click Play on any lecture to watch (local video when downloaded, portal link when online).\n"
            "• Download / Pause / Resume runs right inside each lecture row and automatically hides once finished.\n"
            "• Click Folder on any downloaded lecture to open its exact location directly."
        )

    # ------------------------------------------------------------------
    # Tab 2: Manual Downloader & Resumable Checkpoint Engine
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
        self.start_btn = ttk.Button(btns, text="Download / Resume", command=self._start_manual_download)
        self.start_btn.pack(side="left")
        self.resume_btn = ttk.Button(btns, text="Resume Existing Folder", command=self._pick_resume_folder)
        self.resume_btn.pack(side="left", padx=8)
        self.pause_btn = ttk.Button(btns, text="Pause & Save Checkpoint", command=self._pause_manual, state="disabled")
        self.pause_btn.pack(side="left")
        self.open_manual_folder_btn = ttk.Button(btns, text="Show Folder", command=self._open_manual_folder)
        self.open_manual_folder_btn.pack(side="left", padx=8)

        ttk.Progressbar(parent, variable=self.progress_var, maximum=100).pack(fill="x", pady=(12, 4))
        ttk.Label(parent, textvariable=self.status_var, wraplength=920).pack(anchor="w")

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
                "remember_login": bool(self.remember_login_var.get()),
                "output_dir": self.dir_var.get().strip(),
                "referer": self.referer_var.get().strip(),
                "quality": int(self.quality_var.get()),
                "format": self.format_var.get(),
            }
        )

    def _save_login_clicked(self) -> None:
        try:
            base_url = validate_base_url(self.base_url_var.get())
        except ValueError as exc:
            messagebox.showwarning("Invalid Portal URL", str(exc))
            return

        user = self.username_var.get().strip()
        pwd = self.password_var.get()
        if not user or not pwd:
            messagebox.showwarning("Missing Credentials", "Enter both your Login ID and Password to save.")
            return

        ok, msg = save_login_password(base_url, user, pwd)
        if ok:
            self.remember_login_var.set(True)
            self._persist_safe_prefs()
            self.auth_status_var.set(f"Login saved for {user} (encrypted in OS vault).")
            messagebox.showinfo("Login Saved", f"Saved login ID '{user}' and encrypted password.\n\n{msg}")
        else:
            messagebox.showwarning("Could Not Save Password", msg)

    def _forget_saved_login(self) -> None:
        base_url = self.base_url_var.get().strip() or DEFAULT_IMPARTUS_URL
        user = self.username_var.get().strip()
        delete_saved_password(base_url, user)
        self.remember_login_var.set(False)
        self.username_var.set("")
        self.password_var.set("")
        self._persist_safe_prefs()
        self.auth_status_var.set("Saved login removed.")
        messagebox.showinfo("Login Forgotten", "Removed saved login ID and password from this device.")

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

    def _get_lecture_paths(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> tuple[Path, Path]:
        faculty = lec["professor"] if lec.get("professor") and lec["professor"] != "—" else subj.get("professor", "Faculty")
        course_label = f"{subj.get('code', '')}_{subj.get('name', '')}".strip("_") or "Course"
        return build_lecture_paths(
            base_dir=Path(self.dir_var.get().strip() or (Path.home() / "Downloads" / "imaprtusd_lectures")),
            course_label=course_label,
            faculty_name=faculty,
            lecture_seq=lec.get("seq", 1),
            lecture_title=lec.get("title", "Lecture"),
            quality=int(self.quality_var.get()),
            output_format=self.format_var.get(),
        )

    def _detect_initial_lecture_state(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> Dict[str, Any]:
        key = str(lec.get("ttid") or f"{subj['subject_id']}_{lec['seq']}")
        if key in self._lecture_states and self._lecture_states[key]["status"] == "downloading":
            return self._lecture_states[key]

        lec_dir, video_file = self._get_lecture_paths(subj, lec)
        # Check for any finished mp4/mkv inside this exact structured lecture folder
        existing_video: Optional[Path] = video_file if video_file.exists() else None
        if existing_video is None and lec_dir.exists():
            for ext in ("*.mp4", "*.mkv"):
                found = sorted(lec_dir.glob(ext))
                if found:
                    existing_video = found[0]
                    break

        if existing_video is not None and existing_video.stat().st_size > 0:
            state = {
                "status": "completed",
                "pct": 100.0,
                "done": 1,
                "total": 1,
                "message": "Downloaded",
                "lecture_dir": lec_dir,
                "video_file": existing_video,
            }
            self._lecture_states[key] = state
            return state

        cp_path = lec_dir / "checkpoint.json"
        if cp_path.exists():
            try:
                cp = json.loads(cp_path.read_text(encoding="utf-8"))
                done = len(cp.get("completed_segments", []))
                total = max(1, int(cp.get("total_segments", 1)))
                state = {
                    "status": "paused",
                    "pct": (done / total) * 100.0,
                    "done": done,
                    "total": total,
                    "message": f"Paused ({done}/{total} segs)",
                    "lecture_dir": lec_dir,
                    "video_file": video_file,
                }
                self._lecture_states[key] = state
                return state
            except Exception:
                pass

        is_dl = bool(lec.get("downloadable", True))
        state = {
            "status": "idle" if is_dl else "unavailable",
            "pct": 0.0,
            "done": 0,
            "total": 0,
            "message": "Downloadable" if is_dl else f"Not Downloadable ({lec.get('download_reason', 'Unavailable')})",
            "lecture_dir": lec_dir,
            "video_file": video_file,
        }
        self._lecture_states[key] = state
        return state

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
                    vault_note = ""
                    if self.remember_login_var.get():
                        ok, msg = save_login_password(base_url, user, pwd)
                        if ok:
                            vault_note = " · login saved"
                        else:
                            vault_note = " · vault unavailable"
                            self._append_log(f"NOTE: {msg}")
                    else:
                        delete_saved_password(base_url, user)
                        self.password_var.set("")  # clear password when not saving
                    if self.client.token:
                        self.token_var.set(self.client.token)
                    self._set_auth_ui(True, f"Signed in as {p['display_name']} · {len(s)} course(s){vault_note}")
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
        if not self.remember_login_var.get():
            self.password_var.set("")
        self.sso_token_var.set("")
        self.token_var.set("")
        self.subjects = []
        self.lectures = []
        self.notes = []
        self.selected_subject = None
        self.selected_lecture = None
        self.selected_note = None
        for tree in (self.course_tree, self.note_tree):
            for iid in tree.get_children():
                tree.delete(iid)
        self._clear_lecture_rows()
        self.course_header_var.set("Select a subscribed course on the left to view all lecture videos.")
        msg = (
            "Signed out — saved login kept ready (click Forget Saved Login to remove)."
            if self.remember_login_var.get()
            else "Signed out — session token and cookies cleared."
        )
        self._set_auth_ui(False, msg)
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
        subj = self.subjects[int(sel[0])]
        self.selected_subject = subj
        self.selected_lecture = None
        self.selected_note = None
        self.course_header_var.set(f"{subj['code']} — {subj['name']}  |  Faculty: {subj['professor']}")
        self._set_details_text(
            f"Loading lectures and Backpack notes for:\n{subj['code']} — {subj['name']} (Faculty: {subj['professor']}) ..."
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
                self._populate_lecture_rows(subj_item, l_items)
                self._populate_notes(n_items)
                dl_count = sum(1 for l in l_items if l.get("downloadable", True))
                lines = [
                    f"Course Code:   {subj_item['code']}",
                    f"Course Name:   {subj_item['name']}",
                    f"Faculty Name:  {subj_item['professor']}",
                    f"Session/Term:  {subj_item['session_name']}",
                    f"Subject ID:    {subj_item['subject_id']}",
                    f"Lectures:      {len(l_items)} ({dl_count} downloadable)",
                    f"Backpack:      {len(n_items)} file(s)",
                    "",
                    "Save Folder Structure:",
                    f"  {self.dir_var.get()} / {safe_slug(subj_item['code'] + '_' + subj_item['name'])} / {safe_slug(subj_item['professor'])} / Lecture_XX_<Title> / <video>.mp4",
                ]
                if err:
                    lines.extend(["", f"Note while loading lectures: {err}"])
                self._set_details_text("\n".join(lines))

            self.root.after(0, on_done)

        threading.Thread(target=worker, daemon=True).start()

    def _clear_lecture_rows(self) -> None:
        for child in self.lec_list_frame.winfo_children():
            child.destroy()
        self._lecture_row_widgets.clear()

    def _populate_lecture_rows(self, subj: Dict[str, Any], lectures: List[Dict[str, Any]]) -> None:
        self.lectures = lectures
        self._clear_lecture_rows()

        if not lectures:
            ttk.Label(
                self.lec_list_frame,
                text="No lecture videos found for this course.",
                padding=16,
                foreground="#64748B",
            ).pack(anchor="w")
            return

        for lec in lectures:
            key = str(lec.get("ttid") or f"{subj['subject_id']}_{lec['seq']}")
            faculty = lec["professor"] if lec.get("professor") and lec["professor"] != "—" else subj["professor"]
            state = self._detect_initial_lecture_state(subj, lec)

            card = tk.Frame(
                self.lec_list_frame,
                background="#FFFFFF",
                highlightbackground="#CBD5E1",
                highlightthickness=1,
                padx=10,
                pady=8,
            )
            card.pack(fill="x", padx=4, pady=4)

            top_row = tk.Frame(card, background="#FFFFFF")
            top_row.pack(fill="x")

            # Crisp Video Icon Badge
            vid_icon = tk.Label(
                top_row,
                text="▶ VID",
                background="#EEF2FF",
                foreground="#3730A3",
                font=("Segoe UI", 8, "bold"),
                padx=6,
                pady=3,
            )
            vid_icon.pack(side="left", padx=(0, 8))

            # Title & Faculty metadata
            info = tk.Frame(top_row, background="#FFFFFF")
            info.pack(side="left", fill="x", expand=True)

            title_lbl = tk.Label(
                info,
                text=f"Lecture {lec['seq']}: {lec['title']}",
                background="#FFFFFF",
                foreground="#0F172A",
                font=("Segoe UI", 10, "bold"),
                anchor="w",
                justify="left",
            )
            title_lbl.pack(fill="x")

            meta_text = (
                f"Faculty: {faculty}   |   {lec['date']}   |   {lec['duration']}   |   "
                f"{lec['views']} view(s)   |   Slides: {'Yes' if lec['has_slides'] else 'No'}"
            )
            tk.Label(
                info,
                text=meta_text,
                background="#FFFFFF",
                foreground="#475569",
                font=("Segoe UI", 8),
                anchor="w",
            ).pack(fill="x")

            # Status pill label on top-right
            status_lbl = tk.Label(
                top_row,
                text=state["message"],
                font=("Segoe UI", 8, "bold"),
                padx=8,
                pady=3,
            )
            status_lbl.pack(side="right", padx=(8, 0))

            # Per-lecture progress bar (visible only while downloading / paused)
            pbar_var = tk.DoubleVar(value=state["pct"])
            pbar = ttk.Progressbar(card, variable=pbar_var, maximum=100)

            # Action buttons row
            btn_row = tk.Frame(card, background="#FFFFFF")
            btn_row.pack(fill="x", pady=(6, 0))

            # Play button — visible on EVERY lecture row!
            play_btn = ttk.Button(
                btn_row,
                text="▶ Play Video",
                command=lambda s=subj, l=lec: self._play_lecture(s, l),
            )
            play_btn.pack(side="left")

            # Download / Pause / Resume button — HIDDEN automatically when download is finished or unavailable!
            dl_btn = ttk.Button(
                btn_row,
                text="Download",
                command=lambda s=subj, l=lec: self._on_lecture_dl_button(s, l),
            )

            # Show Folder button — opens exact Course/Faculty/Lecture_XX_Title folder directly!
            folder_btn = ttk.Button(
                btn_row,
                text="📁 Show Folder",
                command=lambda s=subj, l=lec: self._open_lecture_folder(s, l),
            )

            # Chat captions .srt helper
            chat_btn = ttk.Button(
                btn_row,
                text="Chat .srt",
                command=lambda s=subj, l=lec: self._download_chat_for_lecture(s, l),
            )
            chat_btn.pack(side="left", padx=(6, 0))

            # Show short folder preview on right
            lec_dir, _ = self._get_lecture_paths(subj, lec)
            tk.Label(
                btn_row,
                text=f"Folder: {lec_dir.parent.parent.name}/{lec_dir.parent.name}/{lec_dir.name}",
                background="#FFFFFF",
                foreground="#64748B",
                font=("Consolas", 7),
            ).pack(side="right")

            self._lecture_row_widgets[key] = {
                "status_lbl": status_lbl,
                "pbar": pbar,
                "pbar_var": pbar_var,
                "dl_btn": dl_btn,
                "folder_btn": folder_btn,
                "play_btn": play_btn,
                "chat_btn": chat_btn,
            }
            self._apply_lecture_row_state(key, state)

    def _apply_lecture_row_state(self, key: str, state: Dict[str, Any]) -> None:
        w = self._lecture_row_widgets.get(key)
        if not w:
            return

        status = state["status"]
        status_lbl: tk.Label = w["status_lbl"]
        pbar: ttk.Progressbar = w["pbar"]
        pbar_var: tk.DoubleVar = w["pbar_var"]
        dl_btn: ttk.Button = w["dl_btn"]
        folder_btn: ttk.Button = w["folder_btn"]
        play_btn: ttk.Button = w["play_btn"]

        pbar_var.set(state.get("pct", 0.0))

        # Reset dynamic buttons before placing according to state
        dl_btn.pack_forget()
        folder_btn.pack_forget()
        pbar.pack_forget()

        if status == "completed":
            status_lbl.configure(text="✓ Downloaded", background="#CCFBF1", foreground="#0F766E")
            # Hide Download button once download is complete! Show Folder directly next to Play.
            folder_btn.pack(side="left", padx=(6, 0), after=play_btn)
        elif status == "downloading":
            pct = int(round(state.get("pct", 0.0)))
            status_lbl.configure(text=f"Downloading {pct}%", background="#E0E7FF", foreground="#3730A3")
            pbar.pack(fill="x", pady=(6, 0))
            dl_btn.configure(text="⏸ Pause")
            dl_btn.pack(side="left", padx=(6, 0), after=play_btn)
            folder_btn.pack(side="left", padx=(6, 0), after=dl_btn)
        elif status == "paused":
            done = state.get("done", 0)
            total = state.get("total", 0)
            status_lbl.configure(
                text=f"Paused ({done}/{total})" if total else "Paused",
                background="#FEF3C7",
                foreground="#B45309",
            )
            pbar.pack(fill="x", pady=(6, 0))
            dl_btn.configure(text="↻ Resume")
            dl_btn.pack(side="left", padx=(6, 0), after=play_btn)
            folder_btn.pack(side="left", padx=(6, 0), after=dl_btn)
        elif status == "failed":
            status_lbl.configure(text="Interrupted — Retry", background="#FEE2E2", foreground="#B91C1C")
            pbar.pack(fill="x", pady=(6, 0))
            dl_btn.configure(text="↻ Resume")
            dl_btn.pack(side="left", padx=(6, 0), after=play_btn)
            folder_btn.pack(side="left", padx=(6, 0), after=dl_btn)
        elif status == "unavailable":
            status_lbl.configure(text=state.get("message", "Not Downloadable"), background="#FEE2E2", foreground="#991B1B")
            # Download button stays hidden for non-downloadable videos
        else:
            status_lbl.configure(text="Downloadable", background="#DCFCE7", foreground="#166534")
            dl_btn.configure(text="⬇ Download")
            dl_btn.pack(side="left", padx=(6, 0), after=play_btn)

    def _on_lecture_dl_button(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> None:
        key = str(lec.get("ttid") or f"{subj['subject_id']}_{lec['seq']}")
        current = self._lecture_states.get(key, {})
        if current.get("status") == "downloading":
            # Pause this exact lecture and keep its checkpoint folder intact
            self._lecture_cancel_flags[key] = True
            self._append_log(f"Pausing '{lec['title']}' — saving checkpoint...")
            return
        self._start_lecture_download(subj, lec)

    def _start_lecture_download(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> None:
        key = str(lec.get("ttid") or f"{subj['subject_id']}_{lec['seq']}")
        ttid = str(lec.get("ttid") or "")
        if not ttid:
            messagebox.showwarning("Not Downloadable", "This lecture does not have a valid video ID (ttid).")
            return

        self._persist_safe_prefs()
        lec_dir, video_file = self._get_lecture_paths(subj, lec)
        quality = int(self.quality_var.get())
        fmt = self.format_var.get()

        self._lecture_cancel_flags[key] = False
        self._lecture_states[key] = {
            "status": "downloading",
            "pct": self._lecture_states.get(key, {}).get("pct", 0.0),
            "done": self._lecture_states.get(key, {}).get("done", 0),
            "total": self._lecture_states.get(key, {}).get("total", 1),
            "message": "Resolving stream...",
            "lecture_dir": lec_dir,
            "video_file": video_file,
        }
        self._apply_lecture_row_state(key, self._lecture_states[key])

        def worker() -> None:
            try:
                self._append_log(f"[{subj['code']}] Saving into: {lec_dir}")
                streams = self.client.fetch_stream_urls(ttid)
                primary = streams.get("master_m3u8") or ""
                board = streams.get("board_m3u8") or ""
                if not primary:
                    raise RuntimeError("No playable .m3u8 stream URL returned by Impartus for this lecture.")

                def on_prog(done: int, total: int, msg: str, k: str = key) -> None:
                    pct = (done / max(1, total)) * 100.0
                    st = {
                        "status": "downloading",
                        "pct": pct,
                        "done": done,
                        "total": total,
                        "message": msg,
                        "lecture_dir": lec_dir,
                        "video_file": video_file,
                    }
                    self._lecture_states[k] = st
                    self.root.after(0, lambda key_id=k, s_obj=st: self._apply_lecture_row_state(key_id, s_obj))
                    self._append_log(f"[{lec['title']}] {msg}")

                local_m3u8 = download_hls_resumable(
                    playlist_url=primary,
                    work_dir=lec_dir,
                    target_height=quality,
                    headers=self.client.auth_headers(),
                    on_progress=on_prog,
                    should_cancel=lambda k=key: self._lecture_cancel_flags.get(k, False),
                    session=self.client.session,
                )

                board_m3u8: Optional[Path] = None
                if board:
                    board_m3u8 = download_hls_resumable(
                        playlist_url=board,
                        work_dir=lec_dir / "board_view",
                        target_height=quality,
                        headers=self.client.auth_headers(),
                        on_progress=on_prog,
                        should_cancel=lambda k=key: self._lecture_cancel_flags.get(k, False),
                        session=self.client.session,
                    )

                if find_ffmpeg():
                    self._append_log(f"Encoding {quality}p ({fmt}) -> {video_file}")
                    encode_lecture(local_m3u8, video_file, fmt, quality, board_m3u8)
                    done_state = {
                        "status": "completed",
                        "pct": 100.0,
                        "done": 1,
                        "total": 1,
                        "message": "Downloaded",
                        "lecture_dir": lec_dir,
                        "video_file": video_file,
                    }
                    self._lecture_states[key] = done_state
                    self.root.after(0, lambda k=key, s_obj=done_state: self._apply_lecture_row_state(k, s_obj))
                    self._append_log(f"FINISHED: {video_file}")
                else:
                    no_ff = {
                        "status": "paused",
                        "pct": 100.0,
                        "done": 1,
                        "total": 1,
                        "message": "Segments saved — install FFmpeg",
                        "lecture_dir": lec_dir,
                        "video_file": video_file,
                    }
                    self._lecture_states[key] = no_ff
                    self.root.after(
                        0,
                        lambda k=key, s_obj=no_ff: (
                            self._apply_lecture_row_state(k, s_obj),
                            messagebox.showinfo(
                                "Install FFmpeg",
                                f"Video segments were downloaded to:\n{lec_dir}\n\n"
                                "Install FFmpeg (run setup_ffmpeg.bat) and click Resume to merge into a small 1080p .mp4.",
                            ),
                        ),
                    )
            except InterruptedError:
                cur = self._lecture_states.get(key, {})
                paused_state = {
                    "status": "paused",
                    "pct": cur.get("pct", 0.0),
                    "done": cur.get("done", 0),
                    "total": cur.get("total", 0),
                    "message": "Paused — checkpoint saved",
                    "lecture_dir": lec_dir,
                    "video_file": video_file,
                }
                self._lecture_states[key] = paused_state
                self.root.after(0, lambda k=key, s_obj=paused_state: self._apply_lecture_row_state(k, s_obj))
                self._append_log(f"PAUSED: {lec['title']} (progress saved in {lec_dir / 'checkpoint.json'})")
            except Exception as exc:
                err_msg = str(exc)
                cur = self._lecture_states.get(key, {})
                fail_state = {
                    "status": "failed",
                    "pct": cur.get("pct", 0.0),
                    "done": cur.get("done", 0),
                    "total": cur.get("total", 0),
                    "message": f"Error: {err_msg}",
                    "lecture_dir": lec_dir,
                    "video_file": video_file,
                }
                self._lecture_states[key] = fail_state
                self.root.after(
                    0,
                    lambda k=key, s_obj=fail_state, m=err_msg: (
                        self._apply_lecture_row_state(k, s_obj),
                        messagebox.showerror("Lecture Download Error", m),
                    ),
                )
                self._append_log(f"ERROR [{lec['title']}]: {err_msg}")

        threading.Thread(target=worker, daemon=True).start()

    def _play_lecture(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> None:
        key = str(lec.get("ttid") or f"{subj['subject_id']}_{lec['seq']}")
        state = self._detect_initial_lecture_state(subj, lec)
        video_file: Optional[Path] = state.get("video_file")
        if video_file and video_file.exists():
            try:
                if sys.platform.startswith("win"):
                    os.startfile(str(video_file))  # type: ignore[attr-defined]
                elif sys.platform == "darwin":
                    subprocess.Popen(["open", str(video_file)])
                else:
                    subprocess.Popen(["xdg-open", str(video_file)])
                return
            except Exception as exc:
                messagebox.showerror("Cannot Open Video", f"Could not launch player for:\n{video_file}\n\n{exc}")
                return

        # Not downloaded yet — open the lecture portal/stream URL in default browser
        ttid = str(lec.get("ttid") or "")
        if ttid:
            url = f"{self.client.base_url}/api/fetchvideo?ttid={ttid}&type=index.m3u8"
            webbrowser.open(url)
            self._append_log(f"Opened online lecture link for '{lec['title']}' in browser (key={key}).")
        else:
            messagebox.showinfo("Lecture Unavailable", "This lecture has not been downloaded and has no online stream link yet.")

    def _open_lecture_folder(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> None:
        state = self._detect_initial_lecture_state(subj, lec)
        lec_dir: Path = state["lecture_dir"]
        video_file: Optional[Path] = state.get("video_file")
        try:
            if video_file and video_file.exists():
                open_path_in_os(video_file, select_file=True)
            elif lec_dir.exists():
                open_path_in_os(lec_dir, select_file=False)
            else:
                messagebox.showinfo(
                    "Folder Not Created Yet",
                    f"This lecture has not been downloaded yet.\n\nIt will be saved inside:\n{lec_dir}",
                )
        except Exception as exc:
            messagebox.showerror("Open Folder Error", str(exc))

    def _open_base_folder(self) -> None:
        base = Path(self.dir_var.get().strip() or (Path.home() / "Downloads" / "imaprtusd_lectures"))
        base.mkdir(parents=True, exist_ok=True)
        try:
            open_path_in_os(base, select_file=False)
        except Exception as exc:
            messagebox.showerror("Open Folder Error", str(exc))

    def _open_manual_folder(self) -> None:
        if self._last_manual_output and self._last_manual_output.exists():
            open_path_in_os(self._last_manual_output, select_file=self._last_manual_output.is_file())
        else:
            self._open_base_folder()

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

    def _on_note_selected(self, _event: Any) -> None:
        sel = self.note_tree.selection()
        if not sel:
            return
        self.selected_note = self.notes[int(sel[0])]

    def _download_chat_for_lecture(self, subj: Dict[str, Any], lec: Dict[str, Any]) -> None:
        ttid = str(lec.get("ttid") or "")
        if not ttid:
            messagebox.showinfo("No Chat", "No lecture ID available to fetch chat captions.")
            return
        lec_dir, _ = self._get_lecture_paths(subj, lec)
        lec_dir.mkdir(parents=True, exist_ok=True)
        out_path = lec_dir / f"{safe_slug(lec['title'])}.srt"

        def worker() -> None:
            try:
                messages = self.client.fetch_lecture_chat(ttid)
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
                    lambda p=out_path, c=len(messages): messagebox.showinfo("Chat Exported", f"Saved {c} lines to:\n{p}"),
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
        course_folder = safe_slug(f"{subj['code']}_{subj['name']}", max_len=60)
        faculty_folder = safe_slug(subj.get("professor", "Faculty"), max_len=50)
        dest_dir = Path(self.dir_var.get()) / course_folder / faculty_folder / "Backpack_Notes"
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

            summary = f"Saved {saved_count}/{len(notes)} Backpack file(s) to:\n{dest_dir}"
            if failed:
                summary += f"\n({len(failed)} failed — see log)"
            self._last_manual_output = dest_dir
            self.root.after(
                0,
                lambda s=summary: (self.status_var.set(s.replace("\n", " ")), messagebox.showinfo("Backpack Download", s)),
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
    # Manual Downloader & Resume Actions (Tab 2)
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
        self._last_manual_output = folder
        self.status_var.set(
            f"Loaded checkpoint: {done_count}/{total_count} segments already saved. Click 'Download / Resume' to finish."
        )
        self._append_log(f"Loaded checkpoint from {cp_path} ({done_count}/{total_count} complete).")

    def _pause_manual(self) -> None:
        self._manual_cancel_flag = True
        self.status_var.set("Saving checkpoint after current segment...")

    def _start_manual_download(self) -> None:
        url = self.url_var.get().strip()
        if not url.startswith(("http://", "https://")):
            messagebox.showwarning("Invalid URL", "Please enter a valid http:// or https:// .m3u8 playlist URL.")
            return

        self._persist_safe_prefs()
        self._manual_cancel_flag = False
        self.start_btn.configure(state="disabled")
        self.resume_btn.configure(state="disabled")
        self.pause_btn.configure(state="normal")
        self.progress_var.set(0)

        active_session = self.client.session if self.client.is_authenticated else None
        threading.Thread(target=self._manual_worker, args=(url, active_session), daemon=True).start()

    def _manual_worker(self, url: str, session: Optional[Any]) -> None:
        slug = safe_slug(self.name_var.get())
        work_dir = Path(self.dir_var.get()) / slug
        fmt = self.format_var.get()
        quality = int(self.quality_var.get())
        ext = "mkv" if fmt == "mkv-copy" else "mp4"
        out_file = work_dir / f"{slug}_{quality}p.{ext}"
        self._last_manual_output = work_dir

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
                should_cancel=lambda: self._manual_cancel_flag,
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
                    should_cancel=lambda: self._manual_cancel_flag,
                    session=session,
                )

            if find_ffmpeg():
                self.root.after(0, lambda q=quality, e=ext.upper(), f=fmt: self.status_var.set(f"Encoding {q}p {e} ({f})..."))
                self._append_log(f"Running FFmpeg -> {out_file}")
                encode_lecture(local_m3u8, out_file, fmt, quality, board_m3u8)
                self._last_manual_output = out_file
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

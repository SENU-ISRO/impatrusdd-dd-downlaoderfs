"""FFmpeg compact 1080p MP4 encoder and MKV stream-copy muxer (argument-list safe)."""

from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
from typing import Dict, List, Optional


def find_ffmpeg() -> Optional[str]:
    return shutil.which("ffmpeg")


def _format_ts(total_seconds: float, sep: str) -> str:
    safe = max(0, int(total_seconds))
    hrs = safe // 3600
    mins = (safe % 3600) // 60
    secs = safe % 60
    return f"{hrs:02d}:{mins:02d}:{secs:02d}{sep}000"


def export_chat_srt(messages: List[Dict], out_path: Path) -> Path:
    sorted_msgs = sorted(messages, key=lambda m: m.get("timestampSec", 0))
    blocks: List[str] = []
    for idx, msg in enumerate(sorted_msgs, start=1):
        start = float(msg.get("timestampSec", 0))
        next_start = float(sorted_msgs[idx]["timestampSec"]) if idx < len(sorted_msgs) else start + 14.0
        end = max(start + 4.0, min(next_start - 1.0, start + 14.0))
        author = str(msg.get("author", "Student"))
        text = str(msg.get("text", "")).strip()
        blocks.append(f"{idx}\n{_format_ts(start, ',')} --> {_format_ts(end, ',')}\n{author}: {text}")
    out_path.write_text("\n\n".join(blocks) + "\n", encoding="utf-8")
    return out_path


def build_ffmpeg_args(
    regular_m3u8: Path,
    output_file: Path,
    output_format: str = "mp4-hevc",  # "mp4-hevc" | "mp4-h264" | "mkv-copy"
    target_height: int = 1080,
    board_m3u8: Optional[Path] = None,
    subtitle_srt: Optional[Path] = None,
) -> List[str]:
    ffmpeg_bin = find_ffmpeg() or "ffmpeg"
    args: List[str] = [ffmpeg_bin, "-y"]

    whitelist = "file,http,https,tcp,tls,crypto"
    args += ["-allowed_extensions", "ALL", "-protocol_whitelist", whitelist, "-i", str(regular_m3u8)]
    regular_idx = 0
    next_idx = 1

    board_idx = -1
    if board_m3u8 is not None and board_m3u8.exists():
        args += ["-allowed_extensions", "ALL", "-protocol_whitelist", whitelist, "-i", str(board_m3u8)]
        board_idx = next_idx
        next_idx += 1

    sub_idx = -1
    if subtitle_srt is not None and subtitle_srt.exists():
        args += ["-i", str(subtitle_srt)]
        sub_idx = next_idx

    if output_format == "mkv-copy":
        args += ["-map", f"{regular_idx}:v:0", "-map", f"{regular_idx}:a:0?"]
        if board_idx >= 0:
            args += ["-map", f"{board_idx}:v:0"]
        if sub_idx >= 0:
            args += ["-map", f"{sub_idx}:0"]
        args += ["-c", "copy"]
        if sub_idx >= 0:
            args += ["-c:s", "srt"]
        args += ["-metadata:s:v:0", f"title=Regular Camera ({target_height}p)"]
        if board_idx >= 0:
            args += ["-metadata:s:v:1", f"title=Board / Flipped ({target_height}p)"]
        args.append(str(output_file))
        return args

    # Compact MP4 (H.265/HEVC or H.264) tuned for crisp 1080p lecture clarity + low storage size
    if board_idx >= 0:
        half_w = 960 if target_height >= 1080 else 640 if target_height >= 720 else 320
        fc = (
            f"[{regular_idx}:v]scale={half_w}:{target_height}:force_original_aspect_ratio=decrease,"
            f"pad={half_w}:{target_height}:(ow-iw)/2:(oh-ih)/2[v0];"
            f"[{board_idx}:v]scale={half_w}:{target_height}:force_original_aspect_ratio=decrease,"
            f"pad={half_w}:{target_height}:(ow-iw)/2:(oh-ih)/2[v1];"
            "[v0][v1]hstack=inputs=2[vout]"
        )
        args += ["-filter_complex", fc, "-map", "[vout]", "-map", f"{regular_idx}:a:0?"]
    else:
        args += ["-vf", f"scale=-2:{target_height}", "-map", f"{regular_idx}:v:0", "-map", f"{regular_idx}:a:0?"]

    if sub_idx >= 0:
        args += ["-map", f"{sub_idx}:0"]

    if output_format == "mp4-hevc":
        args += [
            "-c:v", "libx265",
            "-tag:v", "hvc1",
            "-preset", "medium",
            "-crf", "27",
            "-x265-params", "aq-mode=2:psy-rd=1.2",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "64k",
            "-ac", "1",
        ]
    else:
        args += [
            "-c:v", "libx264",
            "-preset", "slow",
            "-crf", "26",
            "-profile:v", "high",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "96k",
            "-ac", "1",
        ]

    if sub_idx >= 0:
        args += ["-c:s", "mov_text", "-metadata:s:s:0", "language=eng"]

    args += ["-movflags", "+faststart", str(output_file)]
    return args


def encode_lecture(
    regular_m3u8: Path,
    output_file: Path,
    output_format: str = "mp4-hevc",
    target_height: int = 1080,
    board_m3u8: Optional[Path] = None,
    subtitle_srt: Optional[Path] = None,
) -> Path:
    if find_ffmpeg() is None:
        raise FileNotFoundError(
            "FFmpeg was not found in PATH. Install FFmpeg (e.g. winget install Gyan.FFmpeg) to merge/compress videos."
        )
    output_file.parent.mkdir(parents=True, exist_ok=True)
    args = build_ffmpeg_args(
        regular_m3u8=regular_m3u8,
        output_file=output_file,
        output_format=output_format,
        target_height=target_height,
        board_m3u8=board_m3u8,
        subtitle_srt=subtitle_srt,
    )
    proc = subprocess.run(args, check=False, capture_output=True, text=True)
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-600:]
        raise RuntimeError(f"FFmpeg failed (code {proc.returncode}): {tail}")
    return output_file

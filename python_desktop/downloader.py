"""Resumable HLS segment downloader with JSON checkpoint tracing and AES-128 decryption."""

from __future__ import annotations

import json
from pathlib import Path
import re
import time
from typing import Callable, Dict, List, Optional, Set

import requests
from Crypto.Cipher import AES
from Crypto.Util.Padding import unpad

from hls_parser import HlsKey, HlsSegment, derive_rfc8216_iv, parse_m3u8, pick_best_variant

ProgressCallback = Callable[[int, int, str], None]


def safe_slug(text: str, max_len: int = 64) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", text.strip()).strip("._-")
    return (cleaned or "lecture")[:max_len]


def build_lecture_paths(
    base_dir: Path,
    course_label: str,
    faculty_name: str,
    lecture_seq: object,
    lecture_title: str,
    quality: int = 1080,
    output_format: str = "mp4-hevc",
) -> tuple[Path, Path]:
    """
    Build structured offline folder & video path:
      base_dir / <Course> / <Faculty Name> / Lecture_<NN>_<Title> / Lecture_<NN>_<Title>_<quality>p.<ext>
    """
    ext = "mkv" if output_format == "mkv-copy" else "mp4"
    course_dir = safe_slug(course_label, max_len=60)
    faculty_dir = safe_slug(faculty_name or "Faculty", max_len=50)
    try:
        seq_str = f"{int(str(lecture_seq)):02d}"
    except (TypeError, ValueError):
        seq_str = safe_slug(str(lecture_seq), max_len=8)
    lec_folder = safe_slug(f"Lecture_{seq_str}_{lecture_title}", max_len=72)
    lecture_dir = base_dir / course_dir / faculty_dir / lec_folder
    video_file = lecture_dir / f"{lec_folder}_{quality}p.{ext}"
    return lecture_dir, video_file


def _load_checkpoint(cp_path: Path) -> Dict:
    if cp_path.exists():
        try:
            return json.loads(cp_path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _save_checkpoint(cp_path: Path, data: Dict) -> None:
    cp_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cp_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp_path.replace(cp_path)


def decrypt_aes128_segment(payload: bytes, key_bytes: bytes, key_meta: HlsKey, sequence_number: int) -> bytes:
    iv = key_meta.explicit_iv if key_meta.explicit_iv else derive_rfc8216_iv(sequence_number)
    cipher = AES.new(key_bytes, AES.MODE_CBC, iv)
    decrypted = cipher.decrypt(payload)
    try:
        return unpad(decrypted, AES.block_size)
    except ValueError:
        return decrypted


def build_local_m3u8(segment_entries: List[tuple[str, float]], target_duration: float) -> str:
    lines = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        f"#EXT-X-TARGETDURATION:{max(1, int(round(target_duration)))}",
        "#EXT-X-MEDIA-SEQUENCE:0",
    ]
    for filename, dur in segment_entries:
        lines.append(f"#EXTINF:{dur:.3f},")
        lines.append(filename)
    lines.append("#EXT-X-ENDLIST")
    return "\n".join(lines) + "\n"


def download_hls_resumable(
    playlist_url: str,
    work_dir: Path,
    target_height: int = 1080,
    headers: Optional[Dict[str, str]] = None,
    retries: int = 4,
    timeout_sec: int = 25,
    on_progress: Optional[ProgressCallback] = None,
    should_cancel: Optional[Callable[[], bool]] = None,
    session: Optional[requests.Session] = None,
) -> Path:
    """
    Download an HLS stream segment-by-segment into work_dir/segments,
    recording every completed segment in work_dir/checkpoint.json so any
    interrupted or half-failed download resumes cleanly without re-fetching.
    Returns the path to the generated local offline .m3u8 playlist.
    """
    work_dir.mkdir(parents=True, exist_ok=True)
    seg_dir = work_dir / "segments"
    seg_dir.mkdir(parents=True, exist_ok=True)
    cp_path = work_dir / "checkpoint.json"

    http = session if session is not None else requests.Session()
    req_headers = dict(headers) if headers else None

    # Fetch playlist (resolve master -> target_height variant if needed)
    resp = http.get(playlist_url, headers=req_headers, timeout=timeout_sec)
    resp.raise_for_status()
    parsed = parse_m3u8(resp.text, base_url=playlist_url)

    media_url = playlist_url
    if parsed.playlist_type == "master":
        chosen = pick_best_variant(parsed, target_height=target_height)
        if not chosen:
            raise RuntimeError("Master playlist contained no playable stream variants.")
        media_url = chosen.uri
        if on_progress:
            on_progress(0, 1, f"Selected variant {chosen.resolution} ({chosen.bandwidth // 1000} kbps)")
        media_resp = http.get(media_url, headers=req_headers, timeout=timeout_sec)
        media_resp.raise_for_status()
        parsed = parse_m3u8(media_resp.text, base_url=media_url)

    if parsed.playlist_type != "media" or not parsed.segments:
        raise RuntimeError("No HLS video segments (#EXTINF) found in playlist.")

    # Fetch AES-128 key once if encrypted
    key_bytes: Optional[bytes] = None
    if parsed.key and parsed.key.method == "AES-128":
        if not parsed.key.uri:
            raise RuntimeError("AES-128 stream is missing key URI.")
        key_cache = work_dir / "decryption.key"
        if key_cache.exists() and key_cache.stat().st_size == 16:
            key_bytes = key_cache.read_bytes()
        else:
            key_resp = http.get(parsed.key.uri, headers=req_headers, timeout=timeout_sec)
            key_resp.raise_for_status()
            key_bytes = key_resp.content
            key_cache.write_bytes(key_bytes)

    checkpoint = _load_checkpoint(cp_path)
    completed: Set[int] = set(int(i) for i in checkpoint.get("completed_segments", []))
    total = len(parsed.segments)

    # Re-verify previously recorded segments still exist on disk with non-zero bytes
    valid_completed: Set[int] = set()
    for seg in parsed.segments:
        seg_path = seg_dir / f"seg_{seg.index:05d}.ts"
        if seg.index in completed and seg_path.exists() and seg_path.stat().st_size > 0:
            valid_completed.add(seg.index)
        elif seg_path.exists() and seg_path.stat().st_size > 0 and not checkpoint:
            # Recover orphaned valid segment files even without checkpoint.json
            valid_completed.add(seg.index)
    completed = valid_completed

    local_entries: List[tuple[str, float]] = []
    for seg in parsed.segments:
        if should_cancel and should_cancel():
            _save_checkpoint(
                cp_path,
                {
                    "playlist_url": playlist_url,
                    "media_url": media_url,
                    "total_segments": total,
                    "completed_segments": sorted(completed),
                    "updated_at": time.time(),
                },
            )
            raise InterruptedError("Download paused by user; progress saved to checkpoint.json.")

        seg_filename = f"seg_{seg.index:05d}.ts"
        seg_path = seg_dir / seg_filename
        local_entries.append((f"segments/{seg_filename}", seg.duration_sec))

        if seg.index in completed:
            if on_progress:
                on_progress(len(completed), total, f"Skipped cached segment {seg.index + 1}/{total}")
            continue

        _download_single_segment(http, seg, seg_path, key_bytes, parsed.key, retries, timeout_sec, req_headers)
        completed.add(seg.index)
        _save_checkpoint(
            cp_path,
            {
                "playlist_url": playlist_url,
                "media_url": media_url,
                "total_segments": total,
                "completed_segments": sorted(completed),
                "updated_at": time.time(),
            },
        )
        if on_progress:
            on_progress(len(completed), total, f"Downloaded segment {seg.index + 1}/{total}")

    local_m3u8 = work_dir / "local_playlist.m3u8"
    local_m3u8.write_text(
        build_local_m3u8(local_entries, parsed.target_duration or 10.0),
        encoding="utf-8",
    )
    return local_m3u8


def _download_single_segment(
    session: requests.Session,
    seg: HlsSegment,
    out_path: Path,
    key_bytes: Optional[bytes],
    key_meta: Optional[HlsKey],
    retries: int,
    timeout_sec: int,
    headers: Optional[Dict[str, str]] = None,
) -> None:
    tmp_path = out_path.with_suffix(".ts.part")
    last_err: Optional[Exception] = None
    for attempt in range(1, retries + 1):
        try:
            resp = session.get(seg.uri, headers=headers, timeout=timeout_sec)
            resp.raise_for_status()
            data = resp.content
            if not data:
                raise RuntimeError(f"Empty segment response for index {seg.index}")
            if key_bytes and key_meta and key_meta.method == "AES-128":
                data = decrypt_aes128_segment(data, key_bytes, key_meta, seg.sequence_number)
            tmp_path.write_bytes(data)
            tmp_path.replace(out_path)
            return
        except Exception as exc:
            last_err = exc
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            if attempt < retries:
                time.sleep(min(8.0, 1.5 * attempt))
    raise RuntimeError(f"Failed segment {seg.index} after {retries} retries: {last_err}")

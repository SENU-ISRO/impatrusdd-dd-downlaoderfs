"""
Authorized Impartus API client modeled after paljsingh/impartus-downloader (GPL-3.0).

Supports:
- Default portal URL: https://a.impartus.com (configurable for any campus subdomain)
- Login with college ID / email & password via POST /api/auth/signin
- Optional SSO Bearer token login (kept in memory only — never written to disk)
- Subscribed courses/subjects with full metadata
- Lecture videos list with dates, durations, view counts, slides/chat flags
- Backpack notes / slides / documents listing and safe local download
- Timestamped classroom chat fetching (convertible to .srt via encoder.export_chat_srt)
- Multi-view stream URL resolution (primary + optional board/flipped view .m3u8)
"""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urljoin, urlparse

import requests

DEFAULT_IMPARTUS_URL = "https://a.impartus.com"
DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) imaprtusd-dd-downlaoder/1.1"


def validate_base_url(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    if not cleaned:
        cleaned = DEFAULT_IMPARTUS_URL
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Invalid Impartus URL '{url}'. Example: {DEFAULT_IMPARTUS_URL}")
    return cleaned


def _safe_filename(name: str, fallback: str = "note.pdf", max_len: int = 120) -> str:
    base = Path(name).name.strip()
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", base).strip(" ._")
    if not cleaned:
        cleaned = fallback
    if len(cleaned) > max_len:
        stem = Path(cleaned).stem[: max_len - 12]
        suffix = Path(cleaned).suffix[:11]
        cleaned = f"{stem}{suffix}"
    return cleaned


def _extract_list(payload: Any) -> List[Dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        for key in ("data", "subjects", "courses", "lectures", "videos", "documents", "slides", "items", "chats", "result"):
            val = payload.get(key)
            if isinstance(val, list):
                return [item for item in val if isinstance(item, dict)]
    return []


def _format_duration(raw_seconds: Any) -> str:
    if raw_seconds in (None, ""):
        return "—"
    if isinstance(raw_seconds, str) and ":" in raw_seconds:
        return raw_seconds
    try:
        total = max(0, int(float(raw_seconds)))
    except (TypeError, ValueError):
        return str(raw_seconds)
    hrs, rem = divmod(total, 3600)
    mins, secs = divmod(rem, 60)
    if hrs > 0:
        return f"{hrs}h {mins:02d}m"
    return f"{mins}m {secs:02d}s"


def _parse_chat_timestamp(raw: Any) -> float:
    if raw in (None, ""):
        return 0.0
    if isinstance(raw, (int, float)):
        return max(0.0, float(raw))
    text = str(raw).strip()
    if ":" in text:
        parts = text.split(":")
        try:
            nums = [float(p) for p in parts]
            if len(nums) == 3:
                return nums[0] * 3600 + nums[1] * 60 + nums[2]
            if len(nums) == 2:
                return nums[0] * 60 + nums[1]
        except ValueError:
            pass
    try:
        return max(0.0, float(text))
    except ValueError:
        return 0.0


def _raise_friendly(resp: requests.Response, context: str) -> None:
    if resp.ok:
        return
    if resp.status_code == 401:
        raise PermissionError(f"{context}: Unauthorized (401). Please sign in again or update your session token.")
    if resp.status_code == 403:
        raise PermissionError(f"{context}: Access denied (403). Your account may not be subscribed to this resource.")
    if resp.status_code == 404:
        raise LookupError(f"{context}: Endpoint or item not found (404).")
    snippet = ""
    try:
        body = resp.json()
        if isinstance(body, dict):
            snippet = str(body.get("message") or body.get("error") or "")
    except ValueError:
        snippet = (resp.text or "").strip()[:160]
    suffix = f" — {snippet}" if snippet else ""
    raise RuntimeError(f"{context}: HTTP {resp.status_code}{suffix}")


class ImpartusClient:
    """Session-based API client for campus Impartus portals (e.g., https://a.impartus.com)."""

    def __init__(
        self,
        base_url: str = DEFAULT_IMPARTUS_URL,
        auth_token: str = "",
        user_agent: str = DEFAULT_USER_AGENT,
        referer: str = "",
    ) -> None:
        self.base_url = validate_base_url(base_url)
        self.session = requests.Session()
        self.token: str = ""
        self.user_label: str = ""
        self.is_authenticated: bool = False
        self.user_agent = user_agent or DEFAULT_USER_AGENT
        self.referer = referer.strip() or f"{self.base_url}/"

        self.session.headers.update(
            {
                "User-Agent": self.user_agent,
                "Accept": "application/json, text/plain, */*",
                "Referer": self.referer,
                "Origin": self.base_url,
            }
        )
        if auth_token.strip():
            self.set_token(auth_token.strip())

    def set_base_url(self, base_url: str) -> None:
        self.base_url = validate_base_url(base_url)
        self.referer = f"{self.base_url}/"
        self.session.headers["Referer"] = self.referer
        self.session.headers["Origin"] = self.base_url

    def set_token(self, token: str, label: str = "Token session") -> None:
        cleaned = token.strip()
        if cleaned.lower().startswith("bearer "):
            cleaned = cleaned[7:].strip()
        self.token = cleaned
        if cleaned:
            self.session.headers["Authorization"] = f"Bearer {cleaned}"
            self.is_authenticated = True
            self.user_label = label
        else:
            self.session.headers.pop("Authorization", None)
            self.is_authenticated = bool(self.session.cookies)

    def logout(self) -> None:
        self.token = ""
        self.user_label = ""
        self.is_authenticated = False
        self.session.headers.pop("Authorization", None)
        self.session.cookies.clear()

    def auth_headers(self) -> Dict[str, str]:
        headers = {
            "User-Agent": self.user_agent,
            "Referer": self.referer,
        }
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        return headers

    def login(self, username: str, password: str, timeout_sec: int = 20) -> Dict[str, Any]:
        """Sign in against POST {base_url}/api/auth/signin using college ID/email and password."""
        user = username.strip()
        if not user or not password:
            raise ValueError("Please enter both your Impartus login ID/email and password.")

        url = f"{self.base_url}/api/auth/signin"
        payload = {"username": user, "password": password}
        resp = self.session.post(url, json=payload, timeout=timeout_sec)

        if resp.status_code in (401, 403):
            msg = "Invalid login ID/password, or your college uses SSO (Google/Microsoft login)."
            try:
                body = resp.json()
                if isinstance(body, dict) and (body.get("message") or body.get("error")):
                    msg = str(body.get("message") or body.get("error"))
            except ValueError:
                pass
            raise PermissionError(msg)

        _raise_friendly(resp, "Sign in failed")

        token = ""
        display_name = user
        try:
            body = resp.json()
            if isinstance(body, dict):
                data = body.get("data") if isinstance(body.get("data"), dict) else body
                token = str(
                    body.get("token")
                    or body.get("access_token")
                    or body.get("jwt")
                    or data.get("token")
                    or data.get("access_token")
                    or ""
                ).strip()
                name_val = (
                    data.get("name")
                    or data.get("fullName")
                    or data.get("userName")
                    or data.get("email")
                    or body.get("name")
                )
                if name_val:
                    display_name = str(name_val)
        except ValueError:
            pass

        if token:
            self.set_token(token, label=display_name)
        elif self.session.cookies:
            self.is_authenticated = True
            self.user_label = display_name
        else:
            raise RuntimeError(
                "Login response did not contain a session token or cookie. "
                "If your college uses Google/SSO login, paste your browser Bearer token instead."
            )

        return {
            "logged_in": True,
            "display_name": self.user_label,
            "has_token": bool(self.token),
            "base_url": self.base_url,
        }

    def fetch_subjects(self, timeout_sec: int = 20) -> List[Dict[str, Any]]:
        """Fetch all subscribed courses/subjects with normalized details."""
        candidates = (
            f"{self.base_url}/api/subjects",
            f"{self.base_url}/api/courses",
            f"{self.base_url}/api/subjects/enrolled",
        )
        raw_items: List[Dict[str, Any]] = []
        last_err: Optional[Exception] = None

        for url in candidates:
            try:
                resp = self.session.get(url, timeout=timeout_sec)
                if resp.status_code == 404:
                    continue
                _raise_friendly(resp, "Fetching subscribed courses")
                raw_items = _extract_list(resp.json())
                if raw_items or resp.ok:
                    break
            except PermissionError:
                raise
            except Exception as exc:
                last_err = exc

        if not raw_items and last_err is not None:
            raise last_err

        subjects: List[Dict[str, Any]] = []
        for idx, item in enumerate(raw_items):
            sid = str(item.get("subjectId") or item.get("id") or item.get("courseId") or idx)
            session_id = str(item.get("sessionId") or item.get("termId") or "")
            name = str(item.get("subjectName") or item.get("courseName") or item.get("name") or item.get("title") or f"Course {sid}")
            code = str(item.get("subjectCode") or item.get("courseCode") or item.get("code") or sid)
            professor = str(
                item.get("professorName")
                or item.get("facultyName")
                or item.get("instructor")
                or item.get("teacherName")
                or "—"
            )
            session_name = str(item.get("sessionName") or item.get("semester") or item.get("term") or "—")
            video_count = item.get("videoCount") if item.get("videoCount") is not None else item.get("lectureCount")
            doc_count = item.get("documentCount") if item.get("documentCount") is not None else item.get("backpackCount")
            subjects.append(
                {
                    "subject_id": sid,
                    "session_id": session_id,
                    "code": code,
                    "name": name,
                    "professor": professor,
                    "session_name": session_name,
                    "video_count": video_count if video_count is not None else "—",
                    "doc_count": doc_count if doc_count is not None else "—",
                    "raw": item,
                }
            )
        return subjects

    def fetch_lectures(self, subject_id: str, session_id: str = "", timeout_sec: int = 20) -> List[Dict[str, Any]]:
        """Fetch lectures/videos and full metadata for a subscribed course."""
        candidates = []
        if session_id:
            candidates.append(f"{self.base_url}/api/subjects/{subject_id}/lectures/{session_id}")
        candidates.extend(
            [
                f"{self.base_url}/api/subjects/{subject_id}/lectures",
                f"{self.base_url}/api/courses/{subject_id}/lectures",
                f"{self.base_url}/api/lectures",
            ]
        )

        raw_items: List[Dict[str, Any]] = []
        last_err: Optional[Exception] = None
        for url in candidates:
            params = {"subjectId": subject_id} if url.endswith("/api/lectures") else None
            try:
                resp = self.session.get(url, params=params, timeout=timeout_sec)
                if resp.status_code == 404:
                    continue
                _raise_friendly(resp, "Fetching course lectures")
                raw_items = _extract_list(resp.json())
                if raw_items or resp.ok:
                    break
            except PermissionError:
                raise
            except Exception as exc:
                last_err = exc

        if not raw_items and last_err is not None:
            raise last_err

        lectures: List[Dict[str, Any]] = []
        for idx, item in enumerate(raw_items, start=1):
            ttid = str(item.get("ttid") or item.get("lectureId") or item.get("id") or "")
            seq = item.get("seqNo") or item.get("lectureNo") or idx
            title = str(item.get("topic") or item.get("title") or item.get("name") or f"Lecture {seq}")
            start_time = str(item.get("startTime") or item.get("date") or item.get("createdAt") or "—")
            if "T" in start_time:
                start_time = start_time.split("T", 1)[0]
            duration_raw = item.get("actualDuration") or item.get("duration") or item.get("videoDuration")
            views_count = item.get("views") or item.get("viewCount") or item.get("numViews") or item.get("noOfViews") or 1
            slide_count = item.get("slideCount") or item.get("slidesCount") or item.get("documentCount") or 0
            has_slides = bool(slide_count or item.get("hasSlides") or item.get("hasDocuments"))
            chat_count = item.get("chatCount") or item.get("chatsCount") or 0
            professor = str(item.get("professorName") or item.get("facultyName") or "—")
            description = str(item.get("description") or item.get("summary") or "").strip()

            # Determine whether this lecture video is downloadable
            status_text = str(item.get("status") or item.get("recordingStatus") or "").strip().lower()
            explicit_dl = item.get("isDownloadable")
            if explicit_dl is None:
                explicit_dl = item.get("downloadable")
            if explicit_dl is None:
                explicit_dl = item.get("canDownload")

            has_video_flag = item.get("hasVideo")
            is_live = bool(item.get("isLive"))
            downloadable = True
            download_reason = "Downloadable"

            if not ttid:
                downloadable = False
                download_reason = "No video ID (ttid)"
            elif explicit_dl is False:
                downloadable = False
                download_reason = "Restricted by portal"
            elif has_video_flag is False:
                downloadable = False
                download_reason = "Video not uploaded"
            elif is_live:
                downloadable = False
                download_reason = "Live stream in progress"
            elif status_text in ("upcoming", "scheduled", "processing", "unavailable", "deleted", "pending"):
                downloadable = False
                download_reason = status_text.capitalize()
            elif duration_raw is not None:
                try:
                    if float(duration_raw) <= 0:
                        downloadable = False
                        download_reason = "Empty duration (0s)"
                except (TypeError, ValueError):
                    pass

            lectures.append(
                {
                    "ttid": ttid,
                    "seq": seq,
                    "title": title,
                    "date": start_time,
                    "duration": _format_duration(duration_raw),
                    "views": views_count,
                    "has_slides": has_slides,
                    "slide_count": slide_count,
                    "chat_count": chat_count,
                    "professor": professor,
                    "description": description,
                    "downloadable": downloadable,
                    "download_reason": download_reason,
                    "raw": item,
                }
            )
        return lectures

    def fetch_backpack_notes(
        self,
        subject_id: str,
        session_id: str = "",
        ttid: str = "",
        timeout_sec: int = 20,
    ) -> List[Dict[str, Any]]:
        """Fetch Backpack notes, PDFs, and presentation slides for a course or lecture."""
        candidates: List[tuple[str, Optional[Dict[str, str]]]] = []
        if ttid:
            candidates.extend(
                [
                    (f"{self.base_url}/api/lectures/{ttid}/slides", None),
                    (f"{self.base_url}/api/lectures/{ttid}/documents", None),
                    (f"{self.base_url}/api/lectures/{ttid}/backpack", None),
                ]
            )
        if subject_id:
            params = {"sessionId": session_id} if session_id else None
            candidates.extend(
                [
                    (f"{self.base_url}/api/subjects/{subject_id}/backpack", params),
                    (f"{self.base_url}/api/subjects/{subject_id}/documents", params),
                    (f"{self.base_url}/api/subjects/{subject_id}/slides", params),
                    (f"{self.base_url}/api/backpack", {"subjectId": subject_id, **({"sessionId": session_id} if session_id else {})}),
                ]
            )

        notes: List[Dict[str, Any]] = []
        seen_urls: set[str] = set()
        for url, params in candidates:
            try:
                resp = self.session.get(url, params=params, timeout=timeout_sec)
                if resp.status_code in (404, 405):
                    continue
                if resp.status_code in (401, 403):
                    _raise_friendly(resp, "Fetching Backpack notes")
                if not resp.ok:
                    continue
                raw_items = _extract_list(resp.json())
            except PermissionError:
                raise
            except Exception:
                continue

            for idx, item in enumerate(raw_items):
                file_url = str(
                    item.get("fileUrl")
                    or item.get("downloadUrl")
                    or item.get("url")
                    or item.get("path")
                    or item.get("filePath")
                    or ""
                ).strip()
                if file_url and not file_url.startswith(("http://", "https://")):
                    file_url = urljoin(f"{self.base_url}/", file_url.lstrip("/"))
                dedup_key = file_url or f"{item.get('id') or idx}-{item.get('title') or item.get('fileName')}"
                if dedup_key in seen_urls:
                    continue
                seen_urls.add(dedup_key)

                raw_name = str(item.get("fileName") or item.get("filename") or item.get("name") or "")
                title = str(item.get("title") or item.get("docName") or raw_name or f"Note {idx + 1}")
                ext = Path(raw_name or urlparse(file_url).path).suffix.lstrip(".").upper()
                doc_type = str(item.get("fileType") or item.get("type") or ext or "FILE").upper()
                filename = _safe_filename(raw_name or f"{title}.{doc_type.lower() if doc_type != 'FILE' else 'pdf'}")
                date_val = str(item.get("uploadedAt") or item.get("createdAt") or item.get("date") or "—")
                if "T" in date_val:
                    date_val = date_val.split("T", 1)[0]

                notes.append(
                    {
                        "id": str(item.get("id") or item.get("docId") or idx),
                        "title": title,
                        "filename": filename,
                        "url": file_url,
                        "type": doc_type,
                        "ttid": str(item.get("ttid") or item.get("lectureId") or ttid or "—"),
                        "date": date_val,
                        "raw": item,
                    }
                )
        return notes

    def download_backpack_file(
        self,
        note: Dict[str, Any],
        dest_dir: Path,
        timeout_sec: int = 30,
        on_progress: Optional[Callable[[str], None]] = None,
    ) -> Path:
        """Download a single Backpack slide deck/note PDF safely using the current session."""
        url = str(note.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError(f"No downloadable URL available for '{note.get('title', 'note')}'.")

        dest_dir.mkdir(parents=True, exist_ok=True)
        filename = _safe_filename(str(note.get("filename") or note.get("title") or "note.pdf"))
        out_path = dest_dir / filename
        tmp_path = out_path.with_suffix(out_path.suffix + ".part")

        if on_progress:
            on_progress(f"Downloading Backpack file: {filename}")

        try:
            with self.session.get(url, stream=True, timeout=timeout_sec) as resp:
                _raise_friendly(resp, f"Downloading {filename}")
                with tmp_path.open("wb") as fh:
                    for chunk in resp.iter_content(chunk_size=65536):
                        if chunk:
                            fh.write(chunk)
            tmp_path.replace(out_path)
            if on_progress:
                on_progress(f"Saved Backpack note: {out_path}")
            return out_path
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise

    def fetch_lecture_chat(self, ttid: str, timeout_sec: int = 20) -> List[Dict[str, Any]]:
        """Fetch timestamped classroom chat messages for a lecture (compatible with encoder.export_chat_srt)."""
        candidates = (
            f"{self.base_url}/api/lectures/{ttid}/chats",
            f"{self.base_url}/api/chat/{ttid}",
            f"{self.base_url}/api/videos/{ttid}/chats",
        )
        raw_items: List[Dict[str, Any]] = []
        for url in candidates:
            try:
                resp = self.session.get(url, timeout=timeout_sec)
                if resp.status_code == 404:
                    continue
                if resp.status_code in (401, 403):
                    _raise_friendly(resp, "Fetching lecture chat")
                if resp.ok:
                    raw_items = _extract_list(resp.json())
                    if raw_items:
                        break
            except PermissionError:
                raise
            except Exception:
                continue

        messages: List[Dict[str, Any]] = []
        for item in raw_items:
            text = str(item.get("message") or item.get("text") or item.get("content") or "").strip()
            if not text:
                continue
            author = str(item.get("senderName") or item.get("userName") or item.get("author") or "Student")
            ts_raw = item.get("timestamp") or item.get("timeOffset") or item.get("time") or item.get("createdAt") or 0
            messages.append(
                {
                    "timestampSec": _parse_chat_timestamp(ts_raw),
                    "author": author,
                    "text": text,
                }
            )
        return messages

    def fetch_stream_urls(self, ttid: str, timeout_sec: int = 20) -> Dict[str, Optional[str]]:
        """Resolve primary (and optional board/flipped) HLS .m3u8 URLs for a lecture ttid."""
        url = f"{self.base_url}/api/fetchvideo"
        params = {"ttid": ttid, "token": self.token, "type": "index.m3u8"}
        resp = self.session.get(url, params=params, timeout=timeout_sec)
        _raise_friendly(resp, f"Fetching stream URL for lecture {ttid}")

        content_type = resp.headers.get("Content-Type", "").lower()
        body_text = resp.text.strip()

        # Case 1: JSON response containing primary/secondary URLs
        if "json" in content_type or body_text.startswith("{"):
            try:
                data = resp.json()
                if isinstance(data, dict):
                    inner = data.get("data") if isinstance(data.get("data"), dict) else data
                    primary = str(
                        inner.get("primary")
                        or inner.get("regular")
                        or inner.get("url")
                        or inner.get("master_m3u8")
                        or inner.get("m3u8")
                        or ""
                    ).strip()
                    board = str(
                        inner.get("secondary")
                        or inner.get("board")
                        or inner.get("flipped")
                        or ""
                    ).strip()
                    if primary:
                        return {
                            "master_m3u8": primary,
                            "board_m3u8": board or None,
                        }
            except ValueError:
                pass

        # Case 2: Raw URL string returned directly
        if body_text.startswith(("http://", "https://")):
            lines = [ln.strip() for ln in body_text.splitlines() if ln.strip().startswith(("http://", "https://"))]
            return {
                "master_m3u8": lines[0],
                "board_m3u8": lines[1] if len(lines) > 1 else None,
            }

        # Case 3: Playlist body returned directly from /api/fetchvideo
        if body_text.startswith("#EXTM3U"):
            return {"master_m3u8": resp.url, "board_m3u8": None}

        # Fallback: return the authenticated fetchvideo endpoint URL itself
        return {"master_m3u8": resp.url, "board_m3u8": None}

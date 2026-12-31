"""Authorized Impartus API helper modeled after paljsingh/impartus-downloader."""

from __future__ import annotations

from typing import Dict, List, Optional
import requests


class ImpartusClient:
    """Thin session wrapper for campus Impartus servers you are authorized to access."""

    def __init__(
        self,
        base_url: str,
        auth_token: str = "",
        user_agent: str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) imaprtusd-dd-downlaoder/1.0",
        referer: str = "",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()
        headers: Dict[str, str] = {"User-Agent": user_agent}
        if referer:
            headers["Referer"] = referer
        elif self.base_url:
            headers["Referer"] = f"{self.base_url}/"
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        self.session.headers.update(headers)

    def fetch_subjects(self, timeout_sec: int = 20) -> List[Dict]:
        url = f"{self.base_url}/api/subjects"
        resp = self.session.get(url, timeout=timeout_sec)
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else []

    def fetch_lectures(self, subject_id: str, timeout_sec: int = 20) -> List[Dict]:
        url = f"{self.base_url}/api/subjects/{subject_id}/lectures"
        resp = self.session.get(url, timeout=timeout_sec)
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else []

    def fetch_stream_urls(self, ttid: str, timeout_sec: int = 20) -> Dict[str, Optional[str]]:
        url = f"{self.base_url}/api/fetchvideo"
        resp = self.session.get(url, params={"ttid": ttid, "token": "", "type": "index.m3u8"}, timeout=timeout_sec)
        resp.raise_for_status()
        text = resp.text.strip()
        return {"master_m3u8": text if text.startswith("http") else url}

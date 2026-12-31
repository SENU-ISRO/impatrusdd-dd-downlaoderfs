"""HLS .m3u8 parser with RFC 8216 AES-128 default IV derivation."""

from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Dict, List, Optional
from urllib.parse import urljoin


@dataclass
class HlsVariant:
    bandwidth: int
    resolution: str
    codecs: str
    uri: str


@dataclass
class HlsKey:
    method: str
    uri: Optional[str] = None
    explicit_iv: Optional[bytes] = None
    iv_source: str = "none"


@dataclass
class HlsSegment:
    index: int
    duration_sec: float
    uri: str
    sequence_number: int


@dataclass
class ParsedPlaylist:
    playlist_type: str  # "master" | "media" | "unknown"
    media_sequence: int = 0
    target_duration: float = 0.0
    is_endlist: bool = False
    variants: List[HlsVariant] = field(default_factory=list)
    segments: List[HlsSegment] = field(default_factory=list)
    key: Optional[HlsKey] = None


_ATTR_RE = re.compile(r'([A-Z0-9-]+)=("([^"]*)"|[^,]*)')


def _parse_attrs(raw: str) -> Dict[str, str]:
    attrs: Dict[str, str] = {}
    for match in _ATTR_RE.finditer(raw):
        key = match.group(1)
        val = match.group(3) if match.group(3) is not None else match.group(2)
        attrs[key] = val.strip()
    return attrs


def derive_rfc8216_iv(sequence_number: int) -> bytes:
    """Derive 16-byte big-endian IV from EXT-X-MEDIA-SEQUENCE per RFC 8216 §5.2."""
    safe_seq = max(0, int(sequence_number))
    return safe_seq.to_bytes(16, byteorder="big", signed=False)


def parse_hex_iv(hex_str: str) -> bytes:
    cleaned = hex_str.strip()
    if cleaned.lower().startswith("0x"):
        cleaned = cleaned[2:]
    if len(cleaned) % 2 == 1:
        cleaned = "0" + cleaned
    raw = bytes.fromhex(cleaned)
    return raw.rjust(16, b"\x00")[-16:]


def parse_m3u8(text: str, base_url: str = "") -> ParsedPlaylist:
    result = ParsedPlaylist(playlist_type="unknown")
    pending_stream: Optional[Dict[str, str]] = None
    pending_duration: Optional[float] = None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        if line.startswith("#EXT-X-TARGETDURATION:"):
            try:
                result.target_duration = float(line.split(":", 1)[1].strip())
            except ValueError:
                pass
        elif line.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                result.media_sequence = int(line.split(":", 1)[1].strip())
            except ValueError:
                pass
        elif line.startswith("#EXT-X-ENDLIST"):
            result.is_endlist = True
        elif line.startswith("#EXT-X-KEY:"):
            attrs = _parse_attrs(line[len("#EXT-X-KEY:") :])
            method = attrs.get("METHOD", "NONE").upper()
            key_uri = attrs.get("URI")
            if key_uri and base_url:
                key_uri = urljoin(base_url, key_uri)
            if method == "AES-128":
                if "IV" in attrs and attrs["IV"]:
                    result.key = HlsKey(
                        method="AES-128",
                        uri=key_uri,
                        explicit_iv=parse_hex_iv(attrs["IV"]),
                        iv_source="explicit",
                    )
                else:
                    result.key = HlsKey(
                        method="AES-128",
                        uri=key_uri,
                        explicit_iv=None,
                        iv_source="derived-rfc8216",
                    )
            else:
                result.key = HlsKey(method=method, uri=key_uri, iv_source="none")
        elif line.startswith("#EXT-X-STREAM-INF:"):
            pending_stream = _parse_attrs(line[len("#EXT-X-STREAM-INF:") :])
        elif line.startswith("#EXTINF:"):
            dur_part = line[len("#EXTINF:") :].split(",", 1)[0].strip()
            try:
                pending_duration = float(dur_part)
            except ValueError:
                pending_duration = 0.0
        elif not line.startswith("#"):
            resolved = urljoin(base_url, line) if base_url else line
            if pending_stream is not None:
                try:
                    bw = int(pending_stream.get("AVERAGE-BANDWIDTH") or pending_stream.get("BANDWIDTH") or 0)
                except ValueError:
                    bw = 0
                result.variants.append(
                    HlsVariant(
                        bandwidth=bw,
                        resolution=pending_stream.get("RESOLUTION", "unknown"),
                        codecs=pending_stream.get("CODECS", ""),
                        uri=resolved,
                    )
                )
                pending_stream = None
            elif pending_duration is not None:
                idx = len(result.segments)
                result.segments.append(
                    HlsSegment(
                        index=idx,
                        duration_sec=pending_duration,
                        uri=resolved,
                        sequence_number=result.media_sequence + idx,
                    )
                )
                pending_duration = None

    if result.variants:
        result.playlist_type = "master"
    elif result.segments:
        result.playlist_type = "media"
    return result


def pick_best_variant(playlist: ParsedPlaylist, target_height: int = 1080) -> Optional[HlsVariant]:
    """Select the variant closest to target_height (defaults to 1080p Full HD)."""
    if not playlist.variants:
        return None

    def height_of(variant: HlsVariant) -> int:
        if "x" in variant.resolution.lower():
            parts = variant.resolution.lower().split("x", 1)
            try:
                return int(parts[1])
            except ValueError:
                return 0
        return 0

    exact = [v for v in playlist.variants if height_of(v) == target_height]
    if exact:
        return max(exact, key=lambda v: v.bandwidth)

    under = [v for v in playlist.variants if 0 < height_of(v) <= target_height]
    if under:
        return max(under, key=lambda v: (height_of(v), v.bandwidth))

    return max(playlist.variants, key=lambda v: v.bandwidth)

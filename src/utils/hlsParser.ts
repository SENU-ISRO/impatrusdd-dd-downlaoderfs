import { ParsedHlsKey, ParsedHlsResult, ParsedHlsSegment, ParsedHlsVariant } from '../types';

/**
 * Generates a 16-byte big-endian hexadecimal initialization vector (IV)
 * from an HLS EXT-X-MEDIA-SEQUENCE value, matching RFC 8216 Section 5.2.
 */
export function deriveRfc8216Iv(mediaSequence: number): string {
  const safeSeq = Math.max(0, Math.floor(mediaSequence));
  const hex = BigInt(safeSeq).toString(16).toUpperCase();
  return `0x${hex.padStart(32, '0')}`;
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(attrString)) !== null) {
    const key = match[1];
    const value = match[3] !== undefined ? match[3] : match[2];
    attrs[key] = value.trim();
  }
  return attrs;
}

/**
 * Client-side HLS playlist parser supporting master playlists, media playlists,
 * EXT-X-KEY AES-128 metadata, and RFC 8216 default IV derivation.
 */
export function parseHlsManifest(rawText: string, assumedBitrateBps = 1_800_000): ParsedHlsResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const warnings: string[] = [];
  if (lines.length === 0 || !lines[0].startsWith('#EXTM3U')) {
    warnings.push('Manifest should begin with #EXTM3U header tag.');
  }

  let version: number | undefined;
  let targetDurationSec: number | undefined;
  let mediaSequence = 0;
  let isEndList = false;
  let pendingStreamAttrs: Record<string, string> | null = null;
  let pendingDuration: number | null = null;
  let key: ParsedHlsKey | undefined;

  const variants: ParsedHlsVariant[] = [];
  const segments: ParsedHlsSegment[] = [];

  for (const line of lines) {
    if (line.startsWith('#EXT-X-VERSION:')) {
      const parsed = Number.parseInt(line.split(':')[1], 10);
      if (!Number.isNaN(parsed)) version = parsed;
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      const parsed = Number.parseFloat(line.split(':')[1]);
      if (!Number.isNaN(parsed)) targetDurationSec = parsed;
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      const parsed = Number.parseInt(line.split(':')[1], 10);
      if (!Number.isNaN(parsed)) mediaSequence = parsed;
    } else if (line.startsWith('#EXT-X-ENDLIST')) {
      isEndList = true;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
      const method = attrs.METHOD || 'NONE';
      const explicitIv = attrs.IV;
      const uri = attrs.URI;
      if (method.toUpperCase() === 'AES-128') {
        key = {
          method: 'AES-128',
          uri,
          explicitIv,
          effectiveIvHex: explicitIv ? explicitIv : deriveRfc8216Iv(mediaSequence),
          ivSource: explicitIv ? 'explicit' : 'derived-rfc8216',
        };
      } else {
        key = {
          method,
          uri,
          ivSource: 'none',
        };
      }
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingStreamAttrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
    } else if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      const durationStr = rest.split(',')[0];
      const parsed = Number.parseFloat(durationStr);
      pendingDuration = Number.isNaN(parsed) ? 0 : parsed;
    } else if (!line.startsWith('#')) {
      if (pendingStreamAttrs) {
        variants.push({
          bandwidth: Number.parseInt(pendingStreamAttrs.BANDWIDTH || '0', 10) || 0,
          averageBandwidth: pendingStreamAttrs['AVERAGE-BANDWIDTH']
            ? Number.parseInt(pendingStreamAttrs['AVERAGE-BANDWIDTH'], 10)
            : undefined,
          resolution: pendingStreamAttrs.RESOLUTION || 'Unknown',
          codecs: pendingStreamAttrs.CODECS || 'avc1 / mp4a',
          frameRate: pendingStreamAttrs['FRAME-RATE'],
          uri: line,
        });
        pendingStreamAttrs = null;
      } else if (pendingDuration !== null) {
        segments.push({
          index: segments.length,
          durationSec: pendingDuration,
          uri: line,
          sequenceNumber: mediaSequence + segments.length,
        });
        pendingDuration = null;
      }
    }
  }

  // Re-evaluate derived IV if EXT-X-MEDIA-SEQUENCE appeared after EXT-X-KEY
  if (key && key.method === 'AES-128' && !key.explicitIv) {
    key = {
      ...key,
      effectiveIvHex: deriveRfc8216Iv(mediaSequence),
      ivSource: 'derived-rfc8216',
    };
  }

  const totalDurationSec = segments.reduce((sum, seg) => sum + seg.durationSec, 0);
  const type: ParsedHlsResult['type'] =
    variants.length > 0 ? 'master' : segments.length > 0 ? 'media' : 'unknown';

  const effectiveBitrate =
    variants.length > 0
      ? Math.max(...variants.map((v) => v.averageBandwidth || v.bandwidth || assumedBitrateBps))
      : assumedBitrateBps;

  // Estimate size in MB (megabytes, decimal or binary-ish)
  const effectiveDuration = totalDurationSec > 0 ? totalDurationSec : targetDurationSec ? targetDurationSec * 120 : 0;
  const estimatedSizeMb = Number((((effectiveBitrate / 8) * effectiveDuration) / (1024 * 1024)).toFixed(1));

  if (type === 'unknown') {
    warnings.push('No #EXT-X-STREAM-INF variants or #EXTINF segments were detected.');
  }
  if (type === 'media' && !isEndList) {
    warnings.push('No #EXT-X-ENDLIST tag found (playlist looks like a live sliding window).');
  }
  if (key?.method === 'AES-128' && key.ivSource === 'derived-rfc8216' && key.effectiveIvHex) {
    warnings.push(
      `AES-128 key omits explicit IV=; derived ${key.effectiveIvHex.slice(0, 12)}...${key.effectiveIvHex.slice(-6)} from sequence ${mediaSequence} (RFC 8216).`
    );
  }

  return {
    type,
    version,
    targetDurationSec,
    mediaSequence,
    isEndList,
    variants,
    segments,
    totalDurationSec,
    estimatedSizeMb,
    key,
    warnings,
  };
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytesMb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export function formatBitrate(bps: number): string {
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}

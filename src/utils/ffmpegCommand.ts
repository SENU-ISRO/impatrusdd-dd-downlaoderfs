import { OutputFormat, QualityTier, TrackSelection } from '../types';

export interface FfmpegOptions {
  lectureSlug: string;
  quality: QualityTier;
  outputFormat?: OutputFormat;
  tracks: TrackSelection;
  hasDualView: boolean;
  encrypted: boolean;
  includeLocalKey?: boolean;
}

export interface FormatProfile {
  id: OutputFormat;
  label: string;
  shortLabel: string;
  container: 'mp4' | 'mkv';
  codecLabel: string;
  compressionRatio: number; // fraction of raw video bitrate retained
  audioKbps: number;
  description: string;
}

export const OUTPUT_FORMAT_PROFILES: Record<OutputFormat, FormatProfile> = {
  'mp4-hevc': {
    id: 'mp4-hevc',
    label: 'MP4 · Compact H.265 (HEVC)',
    shortLabel: 'MP4 · HEVC',
    container: 'mp4',
    codecLabel: 'libx265 CRF 27 + AAC 64k mono',
    compressionRatio: 0.24,
    audioKbps: 64,
    description: 'Smallest 1080p file size (~76% smaller) while keeping board equations razor-sharp.',
  },
  'mp4-h264': {
    id: 'mp4-h264',
    label: 'MP4 · Compact H.264',
    shortLabel: 'MP4 · H.264',
    container: 'mp4',
    codecLabel: 'libx264 CRF 26 + AAC 96k mono',
    compressionRatio: 0.36,
    audioKbps: 96,
    description: 'Best balance of small .mp4 size (~64% smaller) and playback on every phone/TV.',
  },
  'mkv-copy': {
    id: 'mkv-copy',
    label: 'MKV · Stream Copy (Original)',
    shortLabel: 'MKV · Copy',
    container: 'mkv',
    codecLabel: '-c copy (zero re-encoding)',
    compressionRatio: 1.0,
    audioKbps: 128,
    description: 'Fastest muxing with dual switchable camera tracks, largest file size.',
  },
};

/**
 * Builds an accurate FFmpeg command:
 * - mp4-hevc: High-efficiency 1080p H.265/HEVC .mp4 for lowest file size & crisp text/board
 * - mp4-h264: Compact 1080p H.264 .mp4 for universal playback compatibility
 * - mkv-copy: Zero-re-encode stream copy (-c copy) preserving dual switchable MKV camera tracks
 */
export function buildFfmpegCommand(opts: FfmpegOptions): string {
  const format: OutputFormat = opts.outputFormat ?? 'mp4-hevc';
  const profile = OUTPUT_FORMAT_PROFILES[format];
  const allowWhitelist = '-allowed_extensions ALL -protocol_whitelist file,http,https,tcp,tls,crypto';
  const useBothViews = opts.tracks.regularView && opts.tracks.boardView && opts.hasDualView;

  const inputs: string[] = [];
  let inputIdx = 0;

  let regularIdx = -1;
  let boardIdx = -1;
  let subIdx = -1;

  if (opts.tracks.regularView) {
    inputs.push(`${allowWhitelist} -i "${opts.lectureSlug}_regular_${opts.quality}.m3u8"`);
    regularIdx = inputIdx++;
  }
  if (opts.tracks.boardView && opts.hasDualView) {
    inputs.push(`${allowWhitelist} -i "${opts.lectureSlug}_board_${opts.quality}.m3u8"`);
    boardIdx = inputIdx++;
  }
  if (opts.tracks.chatCaptions) {
    inputs.push(`-i "${opts.lectureSlug}_chat.srt"`);
    subIdx = inputIdx++;
  }

  const ext = profile.container;
  const outputFile = `${opts.lectureSlug}_${opts.quality}${useBothViews ? '_dual' : ''}.${ext}`;

  // Dual-track stream-copy MKV
  if (format === 'mkv-copy') {
    const maps: string[] = [];
    const metadata: string[] = [];
    if (regularIdx >= 0) {
      maps.push(`-map ${regularIdx}:v:0 -map ${regularIdx}:a:0`);
      metadata.push(`-metadata:s:v:0 title="Regular Camera (${opts.quality})"`);
    }
    if (boardIdx >= 0) {
      maps.push(`-map ${boardIdx}:v:0`);
      const vTrack = regularIdx >= 0 ? 1 : 0;
      metadata.push(`-metadata:s:v:${vTrack} title="Board / Flipped (${opts.quality})"`);
    }
    if (subIdx >= 0) {
      maps.push(`-map ${subIdx}:0`);
      metadata.push(`-metadata:s:s:0 language=eng -metadata:s:s:0 title="Classroom Chat"`);
    }
    return [
      'ffmpeg -y',
      ...inputs.map((inp) => `  ${inp}`),
      ...maps.map((m) => `  ${m}`),
      '  -c copy',
      ...(subIdx >= 0 ? ['  -c:s srt'] : []),
      ...metadata.map((meta) => `  ${meta}`),
      `  "${outputFile}"`,
    ].join(' \\\n');
  }

  // Compact MP4 (H.265/HEVC or H.264) tuned for crisp 1080p lecture clarity + low size
  const maps: string[] = [];
  const filterLines: string[] = [];
  const targetHeight = opts.quality === '1080p' ? 1080 : opts.quality === '720p' ? 720 : 360;

  if (useBothViews) {
    // Side-by-side compact layout keeps both instructor and board visible in one universal MP4
    const halfW = opts.quality === '1080p' ? 960 : opts.quality === '720p' ? 640 : 320;
    filterLines.push(
      `-filter_complex "[${regularIdx}:v]scale=${halfW}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${halfW}:${targetHeight}:(ow-iw)/2:(oh-ih)/2[v0];[${boardIdx}:v]scale=${halfW}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${halfW}:${targetHeight}:(ow-iw)/2:(oh-ih)/2[v1];[v0][v1]hstack=inputs=2[vout]"`
    );
    maps.push(`-map "[vout]" -map ${regularIdx}:a:0?`);
  } else if (regularIdx >= 0) {
    filterLines.push(`-vf "scale=-2:${targetHeight}"`);
    maps.push(`-map ${regularIdx}:v:0 -map ${regularIdx}:a:0?`);
  } else if (boardIdx >= 0) {
    filterLines.push(`-vf "scale=-2:${targetHeight}"`);
    maps.push(`-map ${boardIdx}:v:0`);
  }

  if (subIdx >= 0) {
    maps.push(`-map ${subIdx}:0`);
  }

  const videoCodecArgs =
    format === 'mp4-hevc'
      ? [
          '-c:v libx265',
          '-tag:v hvc1',
          '-preset medium',
          '-crf 27',
          '-x265-params "aq-mode=2:psy-rd=1.2"',
          '-pix_fmt yuv420p',
        ]
      : [
          '-c:v libx264',
          '-preset slow',
          '-crf 26',
          '-profile:v high',
          '-pix_fmt yuv420p',
        ];

  const audioCodecArgs =
    regularIdx >= 0
      ? [`-c:a aac -b:a ${profile.audioKbps}k -ac 1`]
      : ['-an'];

  return [
    'ffmpeg -y',
    ...inputs.map((inp) => `  ${inp}`),
    ...filterLines.map((f) => `  ${f}`),
    ...maps.map((m) => `  ${m}`),
    ...videoCodecArgs.map((c) => `  ${c}`),
    ...audioCodecArgs.map((a) => `  ${a}`),
    ...(subIdx >= 0 ? ['  -c:s mov_text -metadata:s:s:0 language=eng'] : []),
    '  -movflags +faststart',
    `  "${outputFile}"`,
  ].join(' \\\n');
}

/**
 * Generates an executable shell/Termux helper script to fetch and encode a compact 1080p MP4.
 */
export function buildMp4DownloadScript(opts: FfmpegOptions): string {
  const cmd = buildFfmpegCommand(opts);
  const format = opts.outputFormat ?? 'mp4-hevc';
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '# Generated by imaprtusd dd downlaoder',
    `# Target: ${opts.quality} HD · ${OUTPUT_FORMAT_PROFILES[format].label}`,
    '# Requires: ffmpeg compiled with libx265/libx264 and aac',
    '',
    'echo "Processing lecture into compact high-quality output..."',
    cmd,
    'echo "Done! Saved cleanly for offline viewing."',
  ].join('\n');
}

/**
 * Rewrites a remote HLS media playlist to point to local offline segment files
 * and local AES-128 key file so ffmpeg-kit / VLC / ExoPlayer can play fully offline.
 */
export function buildLocalManifestRewrite(
  rawManifest: string,
  localKeyFilename = 'decryption.key',
  segmentPrefix = 'seg_'
): string {
  const lines = rawManifest.split(/\r?\n/);
  let segCounter = 0;

  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('#EXT-X-KEY:')) {
        return trimmed.replace(/URI="[^"]*"/, `URI="./keys/${localKeyFilename}"`);
      }
      if (trimmed.length > 0 && !trimmed.startsWith('#')) {
        const padded = String(segCounter).padStart(4, '0');
        segCounter++;
        return `./segments/${segmentPrefix}${padded}.ts`;
      }
      return line;
    })
    .join('\n');
}

export function slugifyLecture(courseCode: string, title: string): string {
  return `${courseCode}_${title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
}

function safePathSegment(input: string, maxLen = 48): string {
  return (
    input
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '')
      .slice(0, maxLen) || 'item'
  );
}

/**
 * Structured offline folder hierarchy:
 * Course / Faculty Name / Lecture NN - Title / Lecture_NN_Title_<quality>.<ext>
 */
export function buildStructuredLecturePath(opts: {
  courseCode: string;
  courseTitle: string;
  facultyName: string;
  lectureNumber: number;
  lectureTitle: string;
  quality: QualityTier;
  outputFormat?: OutputFormat;
}) {
  const format: OutputFormat = opts.outputFormat ?? 'mp4-hevc';
  const ext = OUTPUT_FORMAT_PROFILES[format].container;
  const courseDir = safePathSegment(`${opts.courseCode}_${opts.courseTitle}`, 48);
  const facultyDir = safePathSegment(opts.facultyName, 40);
  const numStr = String(opts.lectureNumber).padStart(2, '0');
  const lectureDir = safePathSegment(`Lecture_${numStr}_${opts.lectureTitle}`, 56);
  const fileName = `${lectureDir}_${opts.quality}.${ext}`;
  const folderPath = `${courseDir}/${facultyDir}/${lectureDir}`;
  return {
    courseDir,
    facultyDir,
    lectureDir,
    fileName,
    folderPath,
    fullPath: `${folderPath}/${fileName}`,
  };
}

/**
 * Estimates stream-copy vs full H.264/HEVC compact MP4 re-encode effort for the Project Viva chart.
 */
export function estimateMuxBenchmark(durationMin: number) {
  const clamped = Math.max(15, Math.min(120, durationMin));
  const streamCopySec = Math.round(clamped * 0.19 + 1.8);
  const reencodeCpuSec = Math.round(clamped * 14.5);
  const reencodeHwSec = Math.round(clamped * 4.2);

  const streamCopyBatteryPct = Number((clamped * 0.018).toFixed(1));
  const reencodeBatteryPct = Number((clamped * 0.24).toFixed(1));

  // Realistic 1080p lecture file size comparison (MB)
  const raw1080Mb = Math.round(clamped * 60 * ((2.95 * 1_000_000) / 8 / (1024 * 1024)));
  const compactH264Mb = Math.round(raw1080Mb * OUTPUT_FORMAT_PROFILES['mp4-h264'].compressionRatio);
  const compactHevcMb = Math.round(raw1080Mb * OUTPUT_FORMAT_PROFILES['mp4-hevc'].compressionRatio);

  return {
    durationMin: clamped,
    streamCopySec,
    reencodeCpuSec,
    reencodeHwSec,
    speedupFactor: Math.round(reencodeCpuSec / Math.max(1, streamCopySec)),
    streamCopyBatteryPct,
    reencodeBatteryPct,
    streamCopyCpuPct: 8,
    reencodeCpuPct: 92,
    raw1080Mb,
    compactH264Mb,
    compactHevcMb,
    hevcSavingsPct: Math.round((1 - compactHevcMb / Math.max(1, raw1080Mb)) * 100),
    h264SavingsPct: Math.round((1 - compactH264Mb / Math.max(1, raw1080Mb)) * 100),
  };
}

export function estimateDownloadSizeMb(
  durationSec: number,
  quality: QualityTier,
  tracks: TrackSelection,
  hasDualView: boolean,
  outputFormat: OutputFormat = 'mp4-hevc'
): number {
  const profile = OUTPUT_FORMAT_PROFILES[outputFormat];
  const rawBitrateMbps = quality === '360p' ? 0.55 : quality === '720p' ? 1.45 : 2.95;
  const rawVideoMb = ((rawBitrateMbps * 1_000_000) / 8 / (1024 * 1024)) * durationSec;

  // Audio voice track adds compact mono AAC overhead for compressed MP4
  const audioMb = ((profile.audioKbps * 1000) / 8 / (1024 * 1024)) * durationSec;

  let videoTotal = 0;
  if (tracks.regularView) videoTotal += rawVideoMb;
  if (tracks.boardView && hasDualView) {
    // Side-by-side MP4 compression shares canvas/frame area so dual view adds ~35% instead of 78%
    videoTotal += rawVideoMb * (outputFormat === 'mkv-copy' ? 0.78 : 0.35);
  }

  const compressedVideoMb =
    outputFormat === 'mkv-copy'
      ? videoTotal
      : videoTotal * profile.compressionRatio + (tracks.regularView ? audioMb : 0);

  let extras = 0;
  if (tracks.slides) extras += 4.2;
  if (tracks.chatCaptions) extras += 0.2;

  return Number(Math.max(0.2, compressedVideoMb + extras).toFixed(1));
}

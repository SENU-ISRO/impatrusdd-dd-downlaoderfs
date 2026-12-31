import React, { useMemo, useState, useEffect } from 'react';
import { HardDrive, Lock, Check, Download, Sparkles } from 'lucide-react';
import { Course, Lecture, OutputFormat, QualityTier, TrackSelection } from '../types';
import { formatBitrate, formatBytesMb, formatDuration, parseHlsManifest } from '../utils/hlsParser';
import { OUTPUT_FORMAT_PROFILES, estimateDownloadSizeMb } from '../utils/ffmpegCommand';
import { Modal } from './Modal';

interface QualityPickerSheetProps {
  open: boolean;
  onClose: () => void;
  course: Course | null;
  lecture: Lecture | null;
  freeStorageMb: number;
  usedStorageMb: number;
  onConfirm: (
    quality: QualityTier,
    outputFormat: OutputFormat,
    tracks: TrackSelection,
    totalSizeMb: number,
    rawSizeMb: number
  ) => void;
}

const FORMAT_LIST: OutputFormat[] = ['mp4-hevc', 'mp4-h264', 'mkv-copy'];

export const QualityPickerSheet: React.FC<QualityPickerSheetProps> = ({
  open,
  onClose,
  course,
  lecture,
  freeStorageMb,
  usedStorageMb,
  onConfirm,
}) => {
  const [quality, setQuality] = useState<QualityTier>('1080p');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4-hevc');
  const [tracks, setTracks] = useState<TrackSelection>({
    regularView: true,
    boardView: true,
    slides: true,
    chatCaptions: true,
  });

  useEffect(() => {
    if (lecture) {
      setQuality('1080p');
      setOutputFormat('mp4-hevc');
      setTracks({
        regularView: true,
        boardView: lecture.hasDualView,
        slides: lecture.slides.length > 0,
        chatCaptions: lecture.chatLog.length > 0,
      });
    }
  }, [lecture]);

  const parsedMaster = useMemo(() => {
    if (!lecture) return null;
    return parseHlsManifest(lecture.hls.masterPlaylist);
  }, [lecture]);

  if (!lecture || !course) return null;

  const estimatedMb = estimateDownloadSizeMb(
    lecture.durationSec,
    quality,
    tracks,
    lecture.hasDualView,
    outputFormat
  );
  const rawSizeMb = estimateDownloadSizeMb(
    lecture.durationSec,
    quality,
    tracks,
    lecture.hasDualView,
    'mkv-copy'
  );
  const savingsMb = Math.max(0, Number((rawSizeMb - estimatedMb).toFixed(1)));
  const savingsPct = rawSizeMb > 0 ? Math.round((savingsMb / rawSizeMb) * 100) : 0;

  const availableAfterMb = Math.max(0, freeStorageMb - usedStorageMb);
  const remainingAfterMb = availableAfterMb - estimatedMb;
  const enoughStorage = remainingAfterMb >= 0;
  const hasAnyTrack =
    tracks.regularView || (tracks.boardView && lecture.hasDualView) || tracks.slides || tracks.chatCaptions;

  const qualityOptions: Array<{
    tier: QualityTier;
    title: string;
    resolution: string;
    bitrateBps: number;
    recommended?: boolean;
  }> = [
    {
      tier: '1080p',
      title: '1080p — Full HD',
      resolution: parsedMaster?.variants[2]?.resolution || '1920x1080',
      bitrateBps: parsedMaster?.variants[2]?.averageBandwidth || 2_950_000,
      recommended: true,
    },
    {
      tier: '720p',
      title: '720p — Balanced',
      resolution: parsedMaster?.variants[1]?.resolution || '1280x720',
      bitrateBps: parsedMaster?.variants[1]?.averageBandwidth || 1_450_000,
    },
    {
      tier: '360p',
      title: '360p — Data Saver',
      resolution: parsedMaster?.variants[0]?.resolution || '640x360',
      bitrateBps: parsedMaster?.variants[0]?.averageBandwidth || 550_000,
    },
  ];

  const handleToggle = (key: keyof TrackSelection) => {
    setTracks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Download 1080p Compact MP4"
      subtitle={`${course.code} · ${lecture.title} · ${formatDuration(lecture.durationSec)}`}
      variant="sheet"
    >
      <div className="space-y-5">
        {/* Output Container & Compression Profile */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Output Format &amp; Size Optimization
            </h3>
            <span className="text-[11px] font-medium text-teal-700 dark:text-teal-300">
              MP4 default
            </span>
          </div>
          <div className="space-y-2">
            {FORMAT_LIST.map((fmtId) => {
              const profile = OUTPUT_FORMAT_PROFILES[fmtId];
              const selected = outputFormat === fmtId;
              const sizeForFmt = estimateDownloadSizeMb(
                lecture.durationSec,
                quality,
                tracks,
                lecture.hasDualView,
                fmtId
              );
              const fmtSavingsPct =
                rawSizeMb > 0 ? Math.max(0, Math.round((1 - sizeForFmt / rawSizeMb) * 100)) : 0;

              return (
                <button
                  key={fmtId}
                  type="button"
                  onClick={() => setOutputFormat(fmtId)}
                  className={`w-full min-h-[56px] flex items-start justify-between gap-3 px-4 py-3 rounded-2xl border text-left transition-all ${
                    selected
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/45 dark:border-teal-500'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {profile.label}
                      </span>
                      {fmtId === 'mp4-hevc' && (
                        <span className="text-[10px] font-semibold text-teal-800 dark:text-teal-300">
                          Recommended · Smallest
                        </span>
                      )}
                      {selected && (
                        <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {profile.codecLabel} · {profile.description}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatBytesMb(sizeForFmt)}
                    </div>
                    {fmtSavingsPct > 0 && (
                      <div className="text-[10px] font-mono font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                        −{fmtSavingsPct}%
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quality Tier Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Source Resolution
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              master.m3u8
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {qualityOptions.map((opt) => {
              const selected = quality === opt.tier;
              const estForTier = estimateDownloadSizeMb(
                lecture.durationSec,
                opt.tier,
                tracks,
                lecture.hasDualView,
                outputFormat
              );
              return (
                <button
                  key={opt.tier}
                  type="button"
                  onClick={() => setQuality(opt.tier)}
                  className={`min-h-[68px] p-2.5 rounded-2xl border text-center transition-all flex flex-col items-center justify-center ${
                    selected
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/50 dark:border-indigo-500'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {opt.tier}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {opt.recommended ? 'Full HD' : formatBitrate(opt.bitrateBps)}
                  </span>
                  <span className="text-xs font-mono font-semibold text-indigo-700 dark:text-indigo-300 mt-1 tabular-nums">
                    {formatBytesMb(estForTier)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Track Checkboxes */}
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
            Tracks to Bundle
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {[
              {
                key: 'regularView' as const,
                label: 'Regular Camera View',
                detail: 'Primary lecture hall audio & video stream',
                disabled: false,
              },
              {
                key: 'boardView' as const,
                label: 'Board / Flipped View',
                detail: !lecture.hasDualView
                  ? 'Not recorded for this single-camera lecture'
                  : outputFormat === 'mkv-copy'
                  ? 'Stored as second switchable MKV video track'
                  : 'Merged cleanly side-by-side in one compact MP4 frame',
                disabled: !lecture.hasDualView,
              },
              {
                key: 'slides' as const,
                label: 'Backpack Slides (PDF/Deck)',
                detail: `${lecture.slides.length} synchronized vector slide cards (~4.2 MB)`,
                disabled: false,
              },
              {
                key: 'chatCaptions' as const,
                label:
                  outputFormat === 'mkv-copy'
                    ? 'Classroom Chat (.srt embedded)'
                    : 'Classroom Chat (mov_text MP4 subtitles)',
                detail: `${lecture.chatLog.length} timestamped Q&A messages (~0.2 MB)`,
                disabled: false,
              },
            ].map((item) => {
              const checked = item.disabled ? false : tracks[item.key];
              return (
                <label
                  key={item.key}
                  className={`flex items-start gap-3 px-4 py-3 min-h-[50px] transition-colors ${
                    item.disabled
                      ? 'opacity-50 cursor-not-allowed bg-slate-50/70 dark:bg-slate-900/40'
                      : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={item.disabled}
                    onChange={() => handleToggle(item.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.label}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {item.detail}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Compression Savings & Free Storage Check */}
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
          {savingsMb > 0 && (
            <div className="flex items-center justify-between text-xs text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-900 rounded-xl px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Saved vs raw {quality} HLS
              </span>
              <span className="font-mono font-bold tabular-nums">
                −{formatBytesMb(savingsMb)} ({savingsPct}% smaller)
              </span>
            </div>
          )}

          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <HardDrive className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              Final .{OUTPUT_FORMAT_PROFILES[outputFormat].container.toUpperCase()} Estimate
            </span>
            <span className="font-mono font-semibold text-sm tabular-nums text-slate-900 dark:text-white">
              {formatBytesMb(estimatedMb)}
            </span>
          </div>

          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                enoughStorage ? 'bg-teal-600 dark:bg-teal-400' : 'bg-rose-600'
              }`}
              style={{
                width: `${Math.min(
                  100,
                  Math.round(((usedStorageMb + estimatedMb) / Math.max(1, freeStorageMb)) * 100)
                )}%`,
              }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>Available: {formatBytesMb(availableAfterMb)}</span>
            <span
              className={
                enoughStorage
                  ? 'text-teal-700 dark:text-teal-300 font-medium'
                  : 'text-rose-600 font-medium'
              }
            >
              {enoughStorage
                ? `${formatBytesMb(remainingAfterMb)} left after`
                : `Exceeds quota by ${formatBytesMb(Math.abs(remainingAfterMb))}`}
            </span>
          </div>

          {lecture.hls.encrypted && (
            <div className="pt-1 flex items-center gap-1.5 text-xs text-indigo-700 dark:text-indigo-300">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                AES-128 stream · Browser prepares the exact FFmpeg command/script for local MP4 compression.
              </span>
            </div>
          )}
        </div>

        {/* Confirm CTA */}
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!hasAnyTrack || !enoughStorage}
            onClick={() => onConfirm(quality, outputFormat, tracks, estimatedMb, rawSizeMb)}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.99] transition-all"
          >
            <Download className="w-4 h-4" />
            <span>
              Queue {quality} {OUTPUT_FORMAT_PROFILES[outputFormat].container.toUpperCase()} ({formatBytesMb(estimatedMb)})
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

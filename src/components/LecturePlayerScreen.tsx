import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Maximize2,
  Minimize2,
  Captions,
  Download,
  Copy,
  ExternalLink,
  FileText,
  Printer,
  Link2,
  Lock,
  Terminal,
} from 'lucide-react';
import { CaptionStyle, Course, Lecture, OutputFormat, ViewMode } from '../types';
import { formatBitrate, formatBytesMb, formatDuration, parseHlsManifest } from '../utils/hlsParser';
import {
  chatToSrt,
  chatToVtt,
  lectureToMarkdownSummary,
  lectureToPrintableHtml,
  triggerFileDownload,
} from '../utils/subtitleConverter';
import {
  OUTPUT_FORMAT_PROFILES,
  buildFfmpegCommand,
  buildMp4DownloadScript,
  estimateDownloadSizeMb,
  slugifyLecture,
} from '../utils/ffmpegCommand';
import { SlideDiagramSvg } from './LectureVisuals';
import { Modal } from './Modal';

interface LecturePlayerScreenProps {
  course: Course;
  lecture: Lecture;
  initialTimeSec: number;
  captionStyle: CaptionStyle;
  onUpdateCaptionStyle: (next: CaptionStyle) => void;
  onProgressChange: (lectureId: string, sec: number) => void;
  customMediaUrl: string;
  onUpdateCustomMediaUrl: (url: string) => void;
  onOpenDownloadSheet: (course: Course, lecture: Lecture) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning') => void;
}

type PlayerTab = 'chat' | 'slides' | 'specs';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export const LecturePlayerScreen: React.FC<LecturePlayerScreenProps> = ({
  course,
  lecture,
  initialTimeSec,
  captionStyle,
  onUpdateCaptionStyle,
  onProgressChange,
  customMediaUrl,
  onUpdateCustomMediaUrl,
  onOpenDownloadSheet,
  onToast,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(
    Math.min(Math.max(0, initialTimeSec), Math.max(0, lecture.durationSec - 1))
  );
  const [speed, setSpeed] = useState(1);
  const [viewMode, setViewMode] = useState<ViewMode>(lecture.hasDualView ? 'split' : 'regular');
  const [activeTab, setActiveTab] = useState<PlayerTab>('chat');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showVlcModal, setShowVlcModal] = useState(false);
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [useExternalVideo, setUseExternalVideo] = useState(false);
  const [draftUrl, setDraftUrl] = useState(customMediaUrl);
  const [showCaptionControls, setShowCaptionControls] = useState(false);
  const [specFormat, setSpecFormat] = useState<OutputFormat>('mp4-hevc');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedSecRef = useRef<number>(Math.floor(initialTimeSec));

  useEffect(() => {
    const safeStart = Math.min(Math.max(0, initialTimeSec), Math.max(0, lecture.durationSec - 1));
    setCurrentTime(safeStart);
    lastSavedSecRef.current = Math.floor(safeStart);
    setViewMode(lecture.hasDualView ? 'split' : 'regular');
  }, [lecture.id, lecture.hasDualView, lecture.durationSec, initialTimeSec]);

  useEffect(() => {
    const handleFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Simulated playback clock
  useEffect(() => {
    if (!isPlaying || useExternalVideo) return;
    let lastTs = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setCurrentTime((prev) => {
        const next = prev + dt * speed;
        if (next >= lecture.durationSec) {
          setIsPlaying(false);
          onProgressChange(lecture.id, lecture.durationSec);
          return lecture.durationSec;
        }
        if (Math.abs(next - lastSavedSecRef.current) >= 3) {
          lastSavedSecRef.current = Math.floor(next);
          onProgressChange(lecture.id, Math.floor(next));
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, speed, lecture.durationSec, lecture.id, onProgressChange, useExternalVideo]);

  const currentSlide = useMemo(() => {
    const sorted = [...lecture.slides].sort((a, b) => a.timestampSec - b.timestampSec);
    let chosen = sorted[0];
    for (const s of sorted) {
      if (s.timestampSec <= currentTime) chosen = s;
    }
    return chosen;
  }, [lecture.slides, currentTime]);

  const activeChatIndex = useMemo(() => {
    const sorted = lecture.chatLog;
    let idx = -1;
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].timestampSec <= currentTime) idx = i;
    }
    return idx;
  }, [lecture.chatLog, currentTime]);

  const activeCaption = useMemo(() => {
    if (activeChatIndex < 0) return null;
    const msg = lecture.chatLog[activeChatIndex];
    const next = lecture.chatLog[activeChatIndex + 1];
    const visibleUntil = next ? Math.min(next.timestampSec - 0.5, msg.timestampSec + 18) : msg.timestampSec + 18;
    if (currentTime <= visibleUntil) return msg;
    return null;
  }, [lecture.chatLog, activeChatIndex, currentTime]);

  // Draw crisp dual-camera simulated lecture hall canvas
  useEffect(() => {
    if (useExternalVideo) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawRegularView = (x: number, y: number, vw: number, vh: number) => {
      const grad = ctx.createLinearGradient(x, y, x + vw, y + vh);
      grad.addColorStop(0, '#0F172A');
      grad.addColorStop(1, '#1E293B');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, vw, vh);

      // Subtle lecture hall grid lines
      ctx.strokeStyle = 'rgba(148,163,184,0.09)';
      ctx.lineWidth = 1;
      for (let gx = x + 36; gx < x + vw; gx += 48) {
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.lineTo(gx, y + vh);
        ctx.stroke();
      }

      // Animated audio waveform
      const midY = y + vh * 0.62;
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      const samples = 56;
      for (let i = 0; i <= samples; i++) {
        const px = x + vw * 0.08 + (vw * 0.84 * i) / samples;
        const env = Math.sin((i / samples) * Math.PI);
        const amp =
          env *
          (isPlaying ? 26 : 10) *
          (Math.sin(i * 0.45 + currentTime * 3.1) * 0.6 + Math.cos(i * 0.22 - currentTime * 2.1) * 0.4);
        if (i === 0) ctx.moveTo(px, midY + amp);
        else ctx.lineTo(px, midY + amp);
      }
      ctx.stroke();

      // Secondary subtle harmonic wave
      ctx.strokeStyle = 'rgba(129,140,248,0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i <= samples; i++) {
        const px = x + vw * 0.08 + (vw * 0.84 * i) / samples;
        const env = Math.sin((i / samples) * Math.PI);
        const amp = env * (isPlaying ? 16 : 6) * Math.sin(i * 0.65 - currentTime * 2.4);
        if (i === 0) ctx.moveTo(px, midY + amp);
        else ctx.lineTo(px, midY + amp);
      }
      ctx.stroke();

      // Instructor label
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = `600 ${Math.max(12, Math.round(vw * 0.026))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(course.instructor, x + vw * 0.06, y + vh * 0.2);

      ctx.fillStyle = 'rgba(148,163,184,0.9)';
      ctx.font = `500 ${Math.max(10, Math.round(vw * 0.019))}px "DM Sans", sans-serif`;
      ctx.fillText(`Regular Camera · ${course.code}`, x + vw * 0.06, y + vh * 0.2 + Math.max(16, vh * 0.06));
      ctx.fillText(
        isPlaying ? 'Audio waveform live (simulated)' : 'Paused · Ready to scrub',
        x + vw * 0.06,
        y + vh * 0.87
      );
    };

    const drawBoardView = (x: number, y: number, vw: number, vh: number) => {
      // Crisp bright lecture whiteboard (tests caption contrast too!)
      const grad = ctx.createLinearGradient(x, y, x, y + vh);
      grad.addColorStop(0, '#F8FAFC');
      grad.addColorStop(1, '#E2E8F0');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, vw, vh);

      // Whiteboard grid dots
      ctx.fillStyle = 'rgba(15,23,42,0.08)';
      for (let gx = x + 28; gx < x + vw; gx += 32) {
        for (let gy = y + 28; gy < y + vh; gy += 32) {
          ctx.fillRect(gx, gy, 2, 2);
        }
      }

      // Slide header
      ctx.fillStyle = '#3730A3';
      ctx.font = `600 ${Math.max(10, Math.round(vw * 0.02))}px "JetBrains Mono", monospace`;
      ctx.fillText(`Board / Slide ${currentSlide.pageNumber} of ${lecture.slides.length}`, x + vw * 0.06, y + vh * 0.14);

      // Slide title
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${Math.max(13, Math.round(vw * 0.032))}px "Plus Jakarta Sans", sans-serif`;
      const maxTitleLen = vw < 420 ? 28 : 42;
      const titleText =
        currentSlide.title.length > maxTitleLen
          ? `${currentSlide.title.slice(0, maxTitleLen - 1)}…`
          : currentSlide.title;
      ctx.fillText(titleText, x + vw * 0.06, y + vh * 0.27);

      // Highlighted equation strip
      ctx.fillStyle = 'rgba(63,81,181,0.11)';
      ctx.fillRect(x + vw * 0.06, y + vh * 0.36, vw * 0.88, vh * 0.18);
      ctx.fillStyle = '#1E293B';
      ctx.font = `600 ${Math.max(10, Math.round(vw * 0.022))}px "JetBrains Mono", monospace`;
      const maxEqLen = vw < 420 ? 34 : 52;
      const eqText =
        currentSlide.equation.length > maxEqLen
          ? `${currentSlide.equation.slice(0, maxEqLen - 1)}…`
          : currentSlide.equation;
      ctx.fillText(eqText, x + vw * 0.085, y + vh * 0.475);

      // Animated marker curve representing derivation progress
      ctx.strokeStyle = '#0D9488';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      const plotY = y + vh * 0.72;
      const plotW = vw * 0.84;
      const progressFrac = Math.min(1, ((currentTime - currentSlide.timestampSec) % 60) / 16);
      const steps = Math.max(8, Math.floor(42 * (isPlaying ? Math.max(0.35, progressFrac) : 0.9)));
      for (let i = 0; i <= steps; i++) {
        const t = i / 42;
        const px = x + vw * 0.08 + t * plotW;
        const py = plotY - Math.sin(t * Math.PI * 2.5 + currentSlide.pageNumber) * (vh * 0.09) * Math.exp(-t * 1.1);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Axis baseline
      ctx.strokeStyle = 'rgba(15,23,42,0.28)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + vw * 0.08, plotY);
      ctx.lineTo(x + vw * 0.92, plotY);
      ctx.stroke();
    };

    if (viewMode === 'regular' || !lecture.hasDualView) {
      drawRegularView(0, 0, w, h);
    } else if (viewMode === 'board') {
      drawBoardView(0, 0, w, h);
    } else if (viewMode === 'split') {
      drawRegularView(0, 0, w / 2 - 2, h);
      drawBoardView(w / 2 + 2, 0, w / 2 - 2, h);
      ctx.fillStyle = '#334155';
      ctx.fillRect(w / 2 - 2, 0, 4, h);
    } else if (viewMode === 'pip') {
      drawBoardView(0, 0, w, h);
      const pw = w * 0.31;
      const ph = h * 0.36;
      const px = w - pw - 16;
      const py = 16;
      ctx.fillStyle = 'rgba(15,23,42,0.35)';
      ctx.fillRect(px - 3, py - 3, pw + 6, ph + 6);
      drawRegularView(px, py, pw, ph);
    }
  }, [currentTime, isPlaying, viewMode, currentSlide, course, lecture, useExternalVideo]);

  const parsedMaster = useMemo(() => parseHlsManifest(lecture.hls.masterPlaylist), [lecture.hls.masterPlaylist]);
  const parsedMedia = useMemo(() => parseHlsManifest(lecture.hls.sampleMediaPlaylist), [lecture.hls.sampleMediaPlaylist]);

  const slug = slugifyLecture(course.code, lecture.title);
  const specTracks = useMemo(
    () => ({ regularView: true, boardView: lecture.hasDualView, slides: true, chatCaptions: true }),
    [lecture.hasDualView]
  );
  const ffmpegCmd = useMemo(
    () =>
      buildFfmpegCommand({
        lectureSlug: slug,
        quality: '1080p',
        outputFormat: specFormat,
        tracks: specTracks,
        hasDualView: lecture.hasDualView,
        encrypted: lecture.hls.encrypted,
      }),
    [slug, specFormat, specTracks, lecture.hasDualView, lecture.hls.encrypted]
  );
  const specEstSizeMb = estimateDownloadSizeMb(
    lecture.durationSec,
    '1080p',
    specTracks,
    lecture.hasDualView,
    specFormat
  );
  const specRawSizeMb = estimateDownloadSizeMb(
    lecture.durationSec,
    '1080p',
    specTracks,
    lecture.hasDualView,
    'mkv-copy'
  );
  const specSavedPct =
    specRawSizeMb > 0 ? Math.max(0, Math.round((1 - specEstSizeMb / specRawSizeMb) * 100)) : 0;

  const jumpTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(lecture.durationSec, sec));
    setCurrentTime(clamped);
    lastSavedSecRef.current = Math.floor(clamped);
    onProgressChange(lecture.id, Math.floor(clamped));
    if (useExternalVideo && videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  const toggleFullscreen = async () => {
    if (!stageRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      onToast('Fullscreen is restricted in this preview container', 'warning');
    }
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      onToast(`${label} copied`, 'success');
    } catch {
      onToast('Clipboard unavailable', 'warning');
    }
  };

  const handleLoadExternalUrl = () => {
    const trimmed = draftUrl.trim();
    if (!trimmed) {
      setUseExternalVideo(false);
      onUpdateCustomMediaUrl('');
      onToast('Switched back to Demo Canvas Player', 'info');
      return;
    }
    onUpdateCustomMediaUrl(trimmed);
    setUseExternalVideo(true);
    setIsPlaying(false);
    onToast('Loaded custom media URL (CORS permitting)', 'info');
  };

  const captionFontClass =
    captionStyle.fontSize === 'sm'
      ? 'text-[11px] sm:text-xs'
      : captionStyle.fontSize === 'lg'
      ? 'text-sm sm:text-base'
      : 'text-xs sm:text-sm';

  return (
    <div className="space-y-4">
      {/* Lecture Meta Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-indigo-700 dark:text-indigo-300 tabular-nums">
            {course.code} · {course.title} · Lecture {lecture.number}
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-tight mt-0.5">
            {lecture.title}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {course.instructor} · {lecture.date} · {formatDuration(lecture.durationSec)}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenDownloadSheet(course, lecture)}
            className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </button>
          <button
            type="button"
            onClick={() => setShowUrlBar((v) => !v)}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Custom URL</span>
          </button>
        </div>
      </div>

      {/* Optional Custom .m3u8 / .mp4 URL Bar */}
      {showUrlBar && (
        <div className="rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="Paste a CORS-friendly public .mp4 or Safari-supported .m3u8 URL..."
            className="flex-1 min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadExternalUrl}
              className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 transition-colors whitespace-nowrap"
            >
              Load URL
            </button>
            {useExternalVideo && (
              <button
                type="button"
                onClick={() => {
                  setUseExternalVideo(false);
                  onToast('Returned to Demo Canvas Player', 'info');
                }}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
              >
                Use Demo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Video Player Surface */}
      <div
        ref={stageRef}
        className="rounded-3xl overflow-hidden bg-slate-950 border border-slate-200/80 dark:border-slate-800 shadow-lg"
      >
        <div className="relative aspect-video w-full bg-slate-950">
          {useExternalVideo && customMediaUrl ? (
            <video
              ref={videoRef}
              src={customMediaUrl}
              controls
              className="w-full h-full object-contain"
              onError={() => onToast('Browser could not load that URL (check CORS or format)', 'warning')}
            />
          ) : (
            <canvas
              ref={canvasRef}
              width={860}
              height={484}
              onClick={() => setIsPlaying((p) => !p)}
              className="w-full h-full object-cover cursor-pointer"
              aria-label="Simulated dual-camera lecture canvas player"
            />
          )}

          {/* Synced Chat Caption Overlay */}
          {!useExternalVideo && captionStyle.enabled && activeCaption && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-1.5 text-center leading-snug shadow-md ${captionFontClass}`}
                style={{
                  backgroundColor: `rgba(15, 23, 42, ${captionStyle.opacity})`,
                  color: captionStyle.color,
                }}
              >
                <span className="font-semibold mr-1.5">
                  {activeCaption.role === 'professor' ? '[Prof] ' : activeCaption.role === 'ta' ? '[TA] ' : ''}
                  {activeCaption.author}:
                </span>
                <span>{activeCaption.text}</span>
              </div>
            </div>
          )}
        </div>

        {/* Transport & Scrubber Bar */}
        <div className="bg-slate-900 text-slate-100 p-3.5 sm:px-4 space-y-2.5">
          {/* Scrubber */}
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-mono tabular-nums text-slate-300 w-11 text-right shrink-0">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={lecture.durationSec}
              step={1}
              value={Math.floor(currentTime)}
              onChange={(e) => jumpTo(Number(e.target.value))}
              aria-label="Seek lecture timeline"
              className="flex-1 h-2 accent-indigo-400 cursor-pointer"
            />
            <span className="text-[11px] font-mono tabular-nums text-slate-400 w-11 shrink-0">
              {formatDuration(lecture.durationSec)}
            </span>
          </div>

          {/* Primary Buttons Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => jumpTo(currentTime - 10)}
                aria-label="Back 10 seconds"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-800 inline-flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="min-h-[42px] px-4 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => jumpTo(currentTime + 10)}
                aria-label="Forward 10 seconds"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-800 inline-flex items-center justify-center transition-colors"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Speed Toggle */}
              <select
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                aria-label="Playback speed"
                className="min-h-[38px] px-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => onUpdateCaptionStyle({ ...captionStyle, enabled: !captionStyle.enabled })}
                aria-label="Toggle chat captions"
                className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                  captionStyle.enabled
                    ? 'bg-teal-600/30 border-teal-400/60 text-teal-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <Captions className="w-4 h-4" />
                <span className="hidden sm:inline">CC</span>
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label="Toggle fullscreen"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-800 border border-slate-700 inline-flex items-center justify-center hover:bg-slate-700 transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Dual Camera Switcher + Caption Customizer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'regular', label: 'Regular' },
                  { id: 'board', label: 'Board / Flipped' },
                  { id: 'split', label: 'Split View' },
                  { id: 'pip', label: 'PiP' },
                ] as const
              ).map((m) => {
                const disabled = m.id !== 'regular' && !lecture.hasDualView;
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setViewMode(m.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-indigo-500 text-white'
                        : 'text-slate-300 hover:bg-slate-800'
                    } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setShowCaptionControls((v) => !v)}
              className="text-[11px] text-slate-300 hover:text-white underline underline-offset-2 whitespace-nowrap"
            >
              {showCaptionControls ? 'Hide CC Style' : 'Style CC'}
            </button>
          </div>

          {showCaptionControls && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Size</span>
                <div className="flex gap-1">
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onUpdateCaptionStyle({ ...captionStyle, fontSize: sz })}
                      className={`px-2.5 py-1 rounded-lg uppercase text-[10px] font-semibold ${
                        captionStyle.fontSize === sz
                          ? 'bg-indigo-500 text-white'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Color</span>
                <div className="flex gap-1.5">
                  {(['#FFFFFF', '#FEF08A', '#A7F3D0', '#E0E7FF'] as const).map((col) => (
                    <button
                      key={col}
                      type="button"
                      aria-label={`Caption color ${col}`}
                      onClick={() => onUpdateCaptionStyle({ ...captionStyle, color: col })}
                      className={`w-6 h-6 rounded-full border-2 ${
                        captionStyle.color === col ? 'border-indigo-400 scale-110' : 'border-slate-600'
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400 shrink-0">Opacity</span>
                <input
                  type="range"
                  min={0.45}
                  max={0.95}
                  step={0.05}
                  value={captionStyle.opacity}
                  onChange={(e) => onUpdateCaptionStyle({ ...captionStyle, opacity: Number(e.target.value) })}
                  className="flex-1 accent-teal-400"
                />
                <span className="font-mono text-[11px] tabular-nums w-8 text-right">
                  {Math.round(captionStyle.opacity * 100)}%
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* External Player Action */}
      <button
        type="button"
        onClick={() => setShowVlcModal(true)}
        className="w-full min-h-[44px] px-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12192B] text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
      >
        <ExternalLink className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        <span>Open External Player (VLC / MKV Info)</span>
      </button>

      {/* Tabbed Panel Below Player */}
      <div className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="grid grid-cols-3 border-b border-slate-100 dark:border-slate-800">
          {(
            [
              { id: 'chat', label: `Synced Chat (${lecture.chatLog.length})` },
              { id: 'slides', label: `Backpack Slides (${lecture.slides.length})` },
              { id: 'specs', label: 'Stream Specs' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`min-h-[46px] px-2 text-xs sm:text-sm font-semibold border-b-2 transition-colors truncate ${
                activeTab === t.id
                  ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-300 bg-indigo-50/40 dark:bg-indigo-950/30'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-5">
          {/* Synced Chat Tab */}
          {activeTab === 'chat' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tap any classroom message to jump straight to that timestamp.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      triggerFileDownload(chatToSrt(lecture.chatLog), `${slug}_chat.srt`, 'application/x-subrip');
                      onToast(`Downloaded ${slug}_chat.srt`, 'success');
                    }}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Export .srt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerFileDownload(
                        chatToVtt(lecture.chatLog, lecture.title),
                        `${slug}_chat.vtt`,
                        'text/vtt'
                      );
                      onToast(`Downloaded ${slug}_chat.vtt`, 'success');
                    }}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Export .vtt</span>
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto nice-scroll pr-1">
                {lecture.chatLog.map((msg, idx) => {
                  const isActive = idx === activeChatIndex;
                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => jumpTo(msg.timestampSec)}
                      className={`w-full text-left py-2.5 px-3 rounded-xl flex items-start gap-3 transition-colors ${
                        isActive
                          ? 'bg-indigo-50 dark:bg-indigo-950/60'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span
                        className={`font-mono text-xs tabular-nums shrink-0 mt-0.5 ${
                          isActive
                            ? 'text-indigo-700 dark:text-indigo-300 font-semibold'
                            : 'text-teal-700 dark:text-teal-400'
                        }`}
                      >
                        {formatDuration(msg.timestampSec)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {msg.author}
                          {msg.role !== 'student' && (
                            <span className="ml-1.5 font-normal text-indigo-600 dark:text-indigo-300">
                              · {msg.role === 'professor' ? 'Professor' : 'TA'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                          {msg.text}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Backpack Slides Tab */}
          {activeTab === 'slides' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Synchronized Backpack slide deck cards — tap any card to seek.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      triggerFileDownload(
                        lectureToMarkdownSummary(course, lecture),
                        `${slug}_summary.md`,
                        'text/markdown'
                      );
                      onToast(`Exported ${slug}_summary.md`, 'success');
                    }}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Markdown</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerFileDownload(
                        lectureToPrintableHtml(course, lecture),
                        `${slug}_summary.html`,
                        'text/html'
                      );
                      onToast(`Exported printable ${slug}_summary.html`, 'success');
                    }}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Printable HTML</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {lecture.slides.map((slide) => {
                  const isCurrent = slide.id === currentSlide.id;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => jumpTo(slide.timestampSec)}
                      className={`text-left rounded-2xl border p-3.5 space-y-2.5 transition-all ${
                        isCurrent
                          ? 'border-indigo-600 bg-indigo-50/40 dark:border-indigo-400 dark:bg-indigo-950/35'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <SlideDiagramSvg
                        type={slide.diagramType}
                        accent={lecture.accentTone}
                        className="w-full h-24 text-slate-700 dark:text-slate-300"
                      />
                      <div>
                        <div className="text-[11px] font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                          Slide {slide.pageNumber} · {formatDuration(slide.timestampSec)}
                        </div>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 leading-snug">
                          {slide.title}
                        </h4>
                        <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto">
                          {slide.equation}
                        </div>
                        <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc list-inside">
                          {slide.bullets.map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Stream Specs Tab */}
          {activeTab === 'specs' && (
            <div className="space-y-5">
              {/* AES-128 & RFC 8216 */}
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <Lock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Encryption &amp; RFC 8216 IV Status</span>
                </div>
                {parsedMedia.key && parsedMedia.key.method === 'AES-128' ? (
                  <div className="space-y-1 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">
                    <div>METHOD: <span className="text-indigo-700 dark:text-indigo-300 font-semibold">AES-128</span></div>
                    <div>KEY URI: {parsedMedia.key.uri}</div>
                    <div>MEDIA-SEQUENCE: {parsedMedia.mediaSequence}</div>
                    <div>
                      EFFECTIVE IV ({parsedMedia.key.ivSource === 'explicit' ? 'Explicit IV=' : 'Derived RFC 8216 §5.2'}):{' '}
                      <span className="text-teal-700 dark:text-teal-300 font-semibold">{parsedMedia.key.effectiveIvHex}</span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-teal-700 dark:text-teal-300">
                    Clear HLS stream (METHOD=NONE). No decryption key required.
                  </div>
                )}
              </div>

              {/* Variants Table */}
              <div>
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Master-to-Variant Playlist Hierarchy
                </h4>
                <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">Resolution</th>
                        <th className="py-2.5 px-3 font-medium">Bitrate</th>
                        <th className="py-2.5 px-3 font-medium">Codecs</th>
                        <th className="py-2.5 px-3 font-medium">Variant URI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      {parsedMaster.variants.map((v) => (
                        <tr key={v.uri}>
                          <td className="py-2.5 px-3 text-slate-900 dark:text-slate-100">{v.resolution}</td>
                          <td className="py-2.5 px-3 text-indigo-700 dark:text-indigo-300">{formatBitrate(v.averageBandwidth || v.bandwidth)}</td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{v.codecs}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{v.uri}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* FFmpeg 1080p Compact MP4 Command */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      1080p HD Export Command ({OUTPUT_FORMAT_PROFILES[specFormat].label})
                    </h4>
                    <p className="text-[11px] font-mono tabular-nums text-teal-700 dark:text-teal-300 mt-0.5">
                      Est. {formatBytesMb(specEstSizeMb)}
                      {specSavedPct > 0 && ` (−${specSavedPct}% vs ${formatBytesMb(specRawSizeMb)} raw)`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const script = buildMp4DownloadScript({
                          lectureSlug: slug,
                          quality: '1080p',
                          outputFormat: specFormat,
                          tracks: specTracks,
                          hasDualView: lecture.hasDualView,
                          encrypted: lecture.hls.encrypted,
                        });
                        triggerFileDownload(
                          script,
                          `${slug}_1080p_${specFormat}.sh`,
                          'text/x-shellscript'
                        );
                        onToast(`Exported ${slug}_1080p_${specFormat}.sh`, 'success');
                      }}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Terminal className="w-3 h-3" />
                      <span>Export .sh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(ffmpegCmd, '1080p FFmpeg command')}
                      className="min-h-[34px] px-3 rounded-lg bg-indigo-600 text-white text-[11px] font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 transition-colors"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(['mp4-hevc', 'mp4-h264', 'mkv-copy'] as const).map((fmtId) => (
                    <button
                      key={fmtId}
                      type="button"
                      onClick={() => setSpecFormat(fmtId)}
                      className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                        specFormat === fmtId
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {OUTPUT_FORMAT_PROFILES[fmtId].shortLabel}
                    </button>
                  ))}
                </div>

                <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
                  {ffmpegCmd}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* VLC / MKV Info Modal */}
      <Modal
        open={showVlcModal}
        onClose={() => setShowVlcModal(false)}
        title="Dual-Track MKV Playback in VLC"
        subtitle="How offline camera switching maps on Android"
      >
        <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
          <p>
            When <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">ffmpeg-kit</code> muxes this lecture with <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">-c copy</code> into a single Matroska (<code className="font-mono text-xs">.mkv</code>) container, both camera angles live side-by-side without re-encoding:
          </p>
          <ul className="space-y-2 text-xs bg-slate-50 dark:bg-slate-900/70 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 font-mono">
            <li><span className="text-indigo-600 dark:text-indigo-400 font-semibold">Video Track 1:</span> Regular Camera + Primary Audio</li>
            <li><span className="text-teal-600 dark:text-teal-400 font-semibold">Video Track 2:</span> Board / Flipped View (when available)</li>
            <li><span className="text-slate-500 font-semibold">Subtitle Track 1:</span> Classroom Chat (eng, SRT)</li>
          </ul>
          <p className="text-xs">
            In VLC for Android, open the exported file, tap the audio/subtitle icon in the bottom-left corner, and choose <strong>Video Track</strong> to flip instantaneously between the instructor and the whiteboard.
          </p>
          <button
            type="button"
            onClick={() => {
              copyText(ffmpegCmd, 'FFmpeg command');
              setShowVlcModal(false);
            }}
            className="w-full min-h-[44px] rounded-xl bg-indigo-600 text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-indigo-700 transition-colors"
          >
            <Copy className="w-4 h-4" />
            <span>Copy FFmpeg Mux Command</span>
          </button>
        </div>
      </Modal>
    </div>
  );
};

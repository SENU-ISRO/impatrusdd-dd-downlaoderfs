import React, { useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Trash2,
  WifiOff,
  FileText,
  Copy,
  Code2,
  CheckCircle2,
  ListPlus,
  X,
  Terminal,
  FolderOpen,
} from 'lucide-react';
import { DownloadJob } from '../types';
import { getLectureById } from '../data/mockCourses';
import { formatBytesMb, formatDuration } from '../utils/hlsParser';
import { chatToSrt, chatToVtt, triggerFileDownload } from '../utils/subtitleConverter';
import {
  OUTPUT_FORMAT_PROFILES,
  buildFfmpegCommand,
  buildLocalManifestRewrite,
  buildMp4DownloadScript,
  buildStructuredLecturePath,
  slugifyLecture,
} from '../utils/ffmpegCommand';
import { Modal } from './Modal';

interface DownloadsScreenProps {
  downloads: DownloadJob[];
  onPauseJob: (id: string) => void;
  onResumeJob: (id: string) => void;
  onSimulateDrop: (id: string) => void;
  onCancelJob: (id: string) => void;
  onRemoveCompleted: (id: string) => void;
  onPauseAll: () => void;
  onResumeAll: () => void;
  onSimulateBatch: () => void;
  onPlayOffline: (lectureId: string) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning') => void;
}

export const DownloadsScreen: React.FC<DownloadsScreenProps> = ({
  downloads,
  onPauseJob,
  onResumeJob,
  onSimulateDrop,
  onCancelJob,
  onRemoveCompleted,
  onPauseAll,
  onResumeAll,
  onSimulateBatch,
  onPlayOffline,
  onToast,
}) => {
  const [inspectingJob, setInspectingJob] = useState<DownloadJob | null>(null);

  const activeJobs = downloads.filter((d) => d.status !== 'completed');
  const completedJobs = downloads.filter((d) => d.status === 'completed');

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} copied to clipboard`, 'success');
    } catch {
      onToast('Clipboard unavailable in this context', 'warning');
    }
  };

  const handleDownloadSrt = (job: DownloadJob) => {
    const found = getLectureById(job.lectureId);
    if (!found) return;
    const slug = slugifyLecture(found.course.code, found.lecture.title);
    triggerFileDownload(chatToSrt(found.lecture.chatLog), `${slug}_chat.srt`, 'application/x-subrip');
    onToast(`Exported ${slug}_chat.srt`, 'success');
  };

  const handleDownloadVtt = (job: DownloadJob) => {
    const found = getLectureById(job.lectureId);
    if (!found) return;
    const slug = slugifyLecture(found.course.code, found.lecture.title);
    triggerFileDownload(
      chatToVtt(found.lecture.chatLog, found.lecture.title),
      `${slug}_chat.vtt`,
      'text/vtt'
    );
    onToast(`Exported ${slug}_chat.vtt`, 'success');
  };

  const handleCopyFfmpeg = (job: DownloadJob) => {
    const found = getLectureById(job.lectureId);
    if (!found) return;
    const format = job.outputFormat ?? 'mp4-hevc';
    const cmd = buildFfmpegCommand({
      lectureSlug: slugifyLecture(found.course.code, found.lecture.title),
      quality: job.quality,
      outputFormat: format,
      tracks: job.tracks,
      hasDualView: found.lecture.hasDualView,
      encrypted: found.lecture.hls.encrypted,
    });
    copyText(cmd, `${OUTPUT_FORMAT_PROFILES[format].shortLabel} FFmpeg command`);
  };

  const handleExportScript = (job: DownloadJob) => {
    const found = getLectureById(job.lectureId);
    if (!found) return;
    const slug = slugifyLecture(found.course.code, found.lecture.title);
    const format = job.outputFormat ?? 'mp4-hevc';
    const script = buildMp4DownloadScript({
      lectureSlug: slug,
      quality: job.quality,
      outputFormat: format,
      tracks: job.tracks,
      hasDualView: found.lecture.hasDualView,
      encrypted: found.lecture.hls.encrypted,
    });
    triggerFileDownload(script, `${slug}_${job.quality}_${format}.sh`, 'text/x-shellscript');
    onToast(`Saved ${slug}_${job.quality}_${format}.sh`, 'success');
  };

  const inspectedRewrite = inspectingJob
    ? (() => {
        const found = getLectureById(inspectingJob.lectureId);
        if (!found) return '';
        const slug = slugifyLecture(found.course.code, found.lecture.title);
        return buildLocalManifestRewrite(found.lecture.hls.sampleMediaPlaylist, `${slug}.key`);
      })()
    : '';

  const totalSavedMb = completedJobs.reduce((sum, j) => {
    if (!j.rawSizeMb || j.rawSizeMb <= j.totalSizeMb) return sum;
    return sum + (j.rawSizeMb - j.totalSizeMb);
  }, 0);

  return (
    <div className="space-y-6">
      {/* Global Queue Actions */}
      <div className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Resumable 1080p MP4 Queue
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {activeJobs.length} active · {completedJobs.length} offline
            {totalSavedMb > 0 && (
              <span className="text-teal-700 dark:text-teal-300 font-medium">
                {' · '}saved {formatBytesMb(totalSavedMb)} via MP4 compression
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResumeAll}
            disabled={activeJobs.every((j) => j.status === 'downloading') || activeJobs.length === 0}
            className="min-h-[38px] px-3 rounded-xl bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Resume All</span>
          </button>
          <button
            type="button"
            onClick={onPauseAll}
            disabled={!activeJobs.some((j) => j.status === 'downloading')}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Pause className="w-3.5 h-3.5" />
            <span>Pause All</span>
          </button>
          <button
            type="button"
            onClick={onSimulateBatch}
            className="min-h-[38px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors whitespace-nowrap"
          >
            <ListPlus className="w-3.5 h-3.5" />
            <span>Simulate Batch Queue</span>
          </button>
        </div>
      </div>

      {/* Active / Queued Section */}
      <section className="space-y-3">
        <h3 className="font-display text-sm font-semibold text-slate-700 dark:text-slate-300 px-1">
          Active &amp; Queued ({activeJobs.length})
        </h3>
        {activeJobs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Queue is clear. Add lectures from Courses or click <strong>Simulate Batch Queue</strong> above to test 1080p MP4 segment resumption.
          </div>
        ) : (
          <div className="space-y-3">
            {activeJobs.map((job) => {
              const pct = Math.round((job.completedSegments / job.totalSegments) * 100);
              const remainingMb = job.totalSizeMb * (1 - pct / 100);
              const etaSec =
                job.status === 'downloading' && job.speedMbps > 0
                  ? Math.max(1, Math.round((remainingMb * 8) / job.speedMbps))
                  : 0;
              const fmtProfile = OUTPUT_FORMAT_PROFILES[job.outputFormat ?? 'mp4-hevc'];

              return (
                <div
                  key={job.id}
                  className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-indigo-700 dark:text-indigo-300 tabular-nums">
                        {job.courseCode} · {job.quality} · {fmtProfile.shortLabel} · {formatBytesMb(job.totalSizeMb)}
                      </div>
                      <h4 className="text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-white leading-snug">
                        {job.lectureTitle}
                      </h4>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Segment {job.completedSegments} / {job.totalSegments}
                        {job.status === 'downloading' && (
                          <>
                            {' · '}
                            {job.speedMbps.toFixed(1)} MB/s · ETA {formatDuration(etaSec)}
                          </>
                        )}
                        {job.status === 'paused' && ' · Paused'}
                        {job.status === 'queued' && ' · Waiting in queue'}
                        {job.status === 'failed' && ' · Network drop simulated'}
                      </div>
                    </div>
                    <span
                      className={`text-sm font-mono font-semibold tabular-nums shrink-0 ${
                        job.status === 'failed'
                          ? 'text-rose-600 dark:text-rose-400'
                          : job.status === 'paused'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-indigo-600 dark:text-indigo-400'
                      }`}
                    >
                      {pct}%
                    </span>
                  </div>

                  {/* Segment Bar */}
                  <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        job.status === 'failed'
                          ? 'bg-rose-500'
                          : job.status === 'paused'
                          ? 'bg-amber-500'
                          : 'bg-indigo-600 dark:bg-indigo-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {job.errorReason && (
                    <div
                      className={`text-xs rounded-xl px-3 py-2 ${
                        job.status === 'failed'
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900'
                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/70'
                      }`}
                    >
                      {job.errorReason}
                    </div>
                  )}

                  {/* Per-job Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {job.status === 'downloading' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onPauseJob(job.id)}
                          className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSimulateDrop(job.id)}
                          className="min-h-[40px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors"
                        >
                          <WifiOff className="w-3.5 h-3.5" />
                          <span>Simulate Wi-Fi Drop</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onResumeJob(job.id)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 transition-colors"
                      >
                        {job.status === 'failed' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        <span>
                          {job.status === 'failed'
                            ? `Retry from seg ${job.completedSegments + 1}`
                            : `Resume from seg ${job.completedSegments + 1}`}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onCancelJob(job.id)}
                      className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors ml-auto"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Completed Offline Section */}
      <section className="space-y-3">
        <h3 className="font-display text-sm font-semibold text-slate-700 dark:text-slate-300 px-1">
          Completed Offline ({completedJobs.length})
        </h3>
        {completedJobs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No offline lectures cached yet.
          </div>
        ) : (
          <div className="space-y-3">
            {completedJobs.map((job) => {
              const fmtProfile = OUTPUT_FORMAT_PROFILES[job.outputFormat ?? 'mp4-hevc'];
              const savedMb =
                job.rawSizeMb && job.rawSizeMb > job.totalSizeMb ? job.rawSizeMb - job.totalSizeMb : 0;
              const savedPct =
                job.rawSizeMb && savedMb > 0 ? Math.round((savedMb / job.rawSizeMb) * 100) : 0;

              const foundMeta = getLectureById(job.lectureId);
              const folderInfo = foundMeta
                ? buildStructuredLecturePath({
                    courseCode: foundMeta.course.code,
                    courseTitle: foundMeta.course.title,
                    facultyName: foundMeta.course.instructor,
                    lectureNumber: foundMeta.lecture.number,
                    lectureTitle: foundMeta.lecture.title,
                    quality: job.quality,
                    outputFormat: job.outputFormat ?? 'mp4-hevc',
                  })
                : null;

              return (
                <div
                  key={job.id}
                  className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-teal-700 dark:text-teal-300 tabular-nums">
                        {job.courseCode} · {job.quality} · {fmtProfile.shortLabel} · {formatBytesMb(job.totalSizeMb)}
                        {savedPct > 0 && ` (−${savedPct}% vs raw)`}
                      </div>
                      <h4 className="text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-white leading-snug">
                        {job.lectureTitle}
                      </h4>
                      {foundMeta && (
                        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          Faculty: <span className="font-medium text-slate-700 dark:text-slate-300">{foundMeta.course.instructor}</span>
                        </div>
                      )}
                      {folderInfo && (
                        <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {folderInfo.fullPath}
                        </div>
                      )}
                    </div>
                    <CheckCircle2 className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayOffline(job.lectureId)}
                      className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-teal-700 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Play Offline</span>
                    </button>
                    {folderInfo && (
                      <button
                        type="button"
                        onClick={() => copyText(folderInfo.fullPath, 'Lecture folder path')}
                        className="min-h-[40px] px-3 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-xs font-medium text-teal-800 dark:text-teal-300 inline-flex items-center gap-1.5 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Show Folder</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyFfmpeg(job)}
                      className="min-h-[40px] px-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/50 text-xs font-medium text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy {fmtProfile.container.toUpperCase()} Cmd</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportScript(job)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Export .sh Script</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSrt(job)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>.srt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadVtt(job)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>.vtt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectingJob(job)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Local .m3u8</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveCompleted(job.id)}
                      className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Local .m3u8 Rewrite Preview Modal */}
      <Modal
        open={!!inspectingJob}
        onClose={() => setInspectingJob(null)}
        title="Local Relative .m3u8 Rewrite"
        subtitle={inspectingJob ? `${inspectingJob.courseCode} · ${inspectingJob.lectureTitle}` : ''}
        maxWidthClass="max-w-2xl"
      >
        <p className="text-xs text-slate-600 dark:text-slate-400 mb-3">
          Remote segment URLs and AES-128 key URIs are rewritten to relative device paths so offline playback and MP4 compression scripts run cleanly inside Termux, PC FFmpeg, or Android <code className="font-mono">ffmpeg-kit</code>.
        </p>
        <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
          {inspectedRewrite}
        </pre>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => copyText(inspectedRewrite, 'Local .m3u8 rewrite')}
            className="min-h-[42px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Manifest</span>
          </button>
        </div>
      </Modal>
    </div>
  );
};

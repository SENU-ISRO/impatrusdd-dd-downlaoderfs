import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Play,
  Pause,
  RotateCcw,
  Search,
  CheckCircle2,
  FolderOpen,
  Video,
  Copy,
  User,
  BookOpen,
  Ban,
} from 'lucide-react';
import { Course, CourseFilter, DownloadJob, Lecture, PlaybackProgressMap } from '../types';
import { formatBytesMb, formatDuration } from '../utils/hlsParser';
import { buildStructuredLecturePath } from '../utils/ffmpegCommand';
import { Modal } from './Modal';

interface CoursesScreenProps {
  courses: Course[];
  downloads: DownloadJob[];
  progressMap: PlaybackProgressMap;
  onPlayLecture: (lectureId: string) => void;
  onConfigureDownload: (course: Course, lecture: Lecture) => void;
  onPauseJob: (jobId: string) => void;
  onResumeJob: (jobId: string) => void;
  onOpenDownloads: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning') => void;
}

const FILTERS: Array<{ id: CourseFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'offline', label: 'Offline Ready' },
  { id: 'slides', label: 'Has Slides' },
  { id: 'dual', label: 'Dual View' },
];

export const CoursesScreen: React.FC<CoursesScreenProps> = ({
  courses,
  downloads,
  progressMap,
  onPlayLecture,
  onConfigureDownload,
  onPauseJob,
  onResumeJob,
  onOpenDownloads,
  onToast,
}) => {
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<CourseFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    ee301: true,
    ee304: true,
    ee308: false,
    ee312: false,
  });
  const [folderModal, setFolderModal] = useState<{
    course: Course;
    lecture: Lecture;
    job?: DownloadJob;
  } | null>(null);

  const downloadByLecture = useMemo(() => {
    const map = new Map<string, DownloadJob>();
    for (const job of downloads) {
      map.set(job.lectureId, job);
    }
    return map;
  }, [downloads]);

  const stats = useMemo(() => {
    const completedJobs = downloads.filter((d) => d.status === 'completed');
    const cachedCourseSet = new Set(completedJobs.map((d) => d.courseId));
    const storageSavedMb = completedJobs.reduce((acc, d) => acc + d.totalSizeMb, 0);
    return {
      cachedCourses: cachedCourseSet.size,
      totalOffline: completedJobs.length,
      storageSavedMb,
    };
  }, [downloads]);

  const filteredCourses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return courses
      .map((course) => {
        const courseMatchesQuery =
          !q ||
          course.code.toLowerCase().includes(q) ||
          course.title.toLowerCase().includes(q) ||
          course.instructor.toLowerCase().includes(q);

        const matchingLectures = course.lectures.filter((lec) => {
          const job = downloadByLecture.get(lec.id);
          if (activeFilter === 'offline' && job?.status !== 'completed') return false;
          if (activeFilter === 'slides' && lec.slides.length === 0) return false;
          if (activeFilter === 'dual' && !lec.hasDualView) return false;

          if (!q) return true;
          if (courseMatchesQuery) return true;
          return (
            lec.title.toLowerCase().includes(q) ||
            lec.topicTags.some((t) => t.toLowerCase().includes(q)) ||
            lec.instructorNote.toLowerCase().includes(q)
          );
        });

        return { ...course, lectures: matchingLectures };
      })
      .filter((c) => c.lectures.length > 0);
  }, [courses, query, activeFilter, downloadByLecture]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyFolderPath = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('Saved folder path copied', 'success');
    } catch {
      onToast('Clipboard unavailable in this context', 'warning');
    }
  };

  const modalPath = folderModal
    ? buildStructuredLecturePath({
        courseCode: folderModal.course.code,
        courseTitle: folderModal.course.title,
        facultyName: folderModal.course.instructor,
        lectureNumber: folderModal.lecture.number,
        lectureTitle: folderModal.lecture.title,
        quality: folderModal.job?.quality ?? '1080p',
        outputFormat: folderModal.job?.outputFormat ?? 'mp4-hevc',
      })
    : null;

  return (
    <div className="space-y-5">
      {/* Compact Header & Summary Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Cached Courses</div>
          <div className="mt-1 font-display text-2xl font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
            {stats.cachedCourses}
            <span className="text-sm font-normal text-slate-400">/{courses.length}</span>
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Offline Lectures</div>
          <div className="mt-1 font-display text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-300">
            {stats.totalOffline}
            <span className="text-sm font-normal text-slate-400">/16</span>
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Saved Offline</div>
          <div className="mt-1 font-display text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-white truncate">
            {formatBytesMb(stats.storageSavedMb)}
          </div>
        </div>
      </div>

      {/* Search + Filter Chips */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter courses, topics, or faculty..."
            aria-label="Filter courses"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 transition-colors"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {FILTERS.map((f) => {
            const active = activeFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setActiveFilter(f.id)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-all border ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white dark:bg-[#12192B] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Expandable Course Cards */}
      {filteredCourses.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200 dark:border-slate-800 p-8 text-center">
          <BookOpen className="w-8 h-8 mx-auto text-slate-400 mb-2" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">No matching lectures</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Try clearing the search query or switching to the All filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setActiveFilter('all');
            }}
            className="mt-4 min-h-[40px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 transition-colors"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredCourses.map((course) => {
            const expanded = query.trim().length > 0 || activeFilter !== 'all' ? true : !!expandedIds[course.id];
            const offlineCount = course.lectures.filter((l) => downloadByLecture.get(l.id)?.status === 'completed').length;
            const totalWatchedPct = Math.round(
              (course.lectures.reduce((acc, l) => acc + Math.min(1, (progressMap[l.id] || 0) / l.durationSec), 0) /
                Math.max(1, course.lectures.length)) *
                100
            );

            return (
              <section
                key={course.id}
                className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 overflow-hidden transition-shadow"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(course.id)}
                  aria-expanded={expanded}
                  className="w-full p-4 sm:p-5 text-left flex items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-indigo-700 dark:text-indigo-300 tabular-nums">
                      {course.code} · {course.credits} Credits · {course.semester}
                    </div>
                    <h2 className="mt-1 font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white leading-snug">
                      {course.title}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                        <User className="w-3.5 h-3.5" />
                        {course.instructor}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{course.lectures.length} videos</span>
                      <span aria-hidden="true">·</span>
                      <span>{offlineCount} downloaded</span>
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            course.accent === 'teal' || course.accent === 'cyan'
                              ? 'bg-teal-600 dark:bg-teal-400'
                              : 'bg-indigo-600 dark:bg-indigo-400'
                          }`}
                          style={{ width: `${totalWatchedPct}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        {totalWatchedPct}% watched
                      </span>
                    </div>
                  </div>
                  <div className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/70 shrink-0">
                    {expanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                    {course.lectures.map((lecture) => {
                      const watchedSec = progressMap[lecture.id] || 0;
                      const watchedPct = Math.min(100, Math.round((watchedSec / lecture.durationSec) * 100));
                      const job = downloadByLecture.get(lecture.id);
                      const isCompleted = job?.status === 'completed';
                      const isDownloading = job?.status === 'downloading';
                      const isPausedOrFailed =
                        job?.status === 'paused' || job?.status === 'failed' || job?.status === 'queued';
                      const isDownloadable = lecture.hls.variants.length > 0 && lecture.durationSec > 0;
                      const dlPct = job ? Math.round((job.completedSegments / Math.max(1, job.totalSegments)) * 100) : 0;

                      const structuredPath = buildStructuredLecturePath({
                        courseCode: course.code,
                        courseTitle: course.title,
                        facultyName: course.instructor,
                        lectureNumber: lecture.number,
                        lectureTitle: lecture.title,
                        quality: job?.quality ?? '1080p',
                        outputFormat: job?.outputFormat ?? 'mp4-hevc',
                      });

                      return (
                        <div
                          key={lecture.id}
                          className="p-4 sm:px-5 flex flex-col gap-3 hover:bg-slate-50/40 dark:hover:bg-slate-900/30 transition-colors"
                        >
                          <div className="flex items-start gap-3">
                            {/* Video Icon for every lecture */}
                            <div
                              aria-hidden="true"
                              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 mt-0.5 ${
                                isCompleted
                                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                  : isDownloadable
                                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <Video className="w-5 h-5" />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                  Lecture {lecture.number} · {lecture.date} · {formatDuration(lecture.durationSec)}
                                </div>

                                {/* Clear Downloadable / Downloaded / Unavailable Status */}
                                {isCompleted ? (
                                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-300 shrink-0">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Downloaded
                                  </span>
                                ) : isDownloadable ? (
                                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                    Downloadable
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 shrink-0">
                                    <Ban className="w-3.5 h-3.5" />
                                    Not Downloadable
                                  </span>
                                )}
                              </div>

                              <h3 className="mt-0.5 text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {lecture.title}
                              </h3>

                              {/* Faculty Name on every single video row */}
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  Faculty: {course.instructor}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.hasDualView ? '2 Views' : '1 View'}</span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.slides.length} Slides</span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.hls.encrypted ? 'AES-128' : 'Clear HLS'}</span>
                              </div>
                            </div>
                          </div>

                          {/* Live inline download progress bar */}
                          {job && !isCompleted && (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                <span>
                                  {isDownloading
                                    ? `Downloading · ${job.completedSegments}/${job.totalSegments} segs`
                                    : job.status === 'failed'
                                    ? `Interrupted at ${job.completedSegments}/${job.totalSegments}`
                                    : `Paused at ${job.completedSegments}/${job.totalSegments}`}
                                </span>
                                <span>{dlPct}%</span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    job.status === 'failed'
                                      ? 'bg-rose-500'
                                      : isPausedOrFailed
                                      ? 'bg-amber-500'
                                      : 'bg-indigo-600 dark:bg-indigo-400'
                                  }`}
                                  style={{ width: `${dlPct}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {/* Watched progress bar */}
                          {watchedPct > 0 && !job && (
                            <div className="flex items-center gap-2.5">
                              <div className="flex-1 h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
                                  style={{ width: `${watchedPct}%` }}
                                />
                              </div>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                {watchedPct}%
                              </span>
                            </div>
                          )}

                          {/* Action Buttons: Play always shown; Download -> Pause/Resume -> HIDDEN when done; Folder shown directly */}
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onPlayLecture(lecture.id)}
                              className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-indigo-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>{watchedPct > 0 && watchedPct < 98 ? 'Play (Resume)' : 'Play Video'}</span>
                            </button>

                            {/* Not started & downloadable -> Download button */}
                            {!job && isDownloadable && (
                              <button
                                type="button"
                                onClick={() => onConfigureDownload(course, lecture)}
                                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download</span>
                              </button>
                            )}

                            {/* Active download -> Inline Pause button */}
                            {job && isDownloading && (
                              <button
                                type="button"
                                onClick={() => onPauseJob(job.id)}
                                className="min-h-[40px] px-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Pause className="w-3.5 h-3.5" />
                                <span>Pause</span>
                              </button>
                            )}

                            {/* Paused / Failed / Queued -> Inline Resume button */}
                            {job && isPausedOrFailed && (
                              <button
                                type="button"
                                onClick={() => onResumeJob(job.id)}
                                className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Resume</span>
                              </button>
                            )}

                            {/* Completed -> Download button is HIDDEN; show Folder button right next to Play */}
                            {(isCompleted || job) && (
                              <button
                                type="button"
                                onClick={() => setFolderModal({ course, lecture, job })}
                                className="min-h-[40px] px-3.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors whitespace-nowrap shrink-0"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                                <span>Show Folder</span>
                              </button>
                            )}

                            {job && !isCompleted && (
                              <button
                                type="button"
                                onClick={onOpenDownloads}
                                className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:underline whitespace-nowrap shrink-0"
                              >
                                Queue →
                              </button>
                            )}
                          </div>

                          {/* Compact Folder Preview on completed lectures */}
                          {isCompleted && (
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              Saved: {structuredPath.fullPath}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Structured Saved Folder Modal */}
      <Modal
        open={!!folderModal}
        onClose={() => setFolderModal(null)}
        title="Lecture Video Folder Location"
        subtitle={
          folderModal
            ? `${folderModal.course.code} · Faculty: ${folderModal.course.instructor}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {modalPath && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 text-xs font-mono space-y-1.5 text-slate-700 dark:text-slate-200">
              <div>Course: <span className="font-semibold text-indigo-700 dark:text-indigo-300">{modalPath.courseDir}/</span></div>
              <div className="pl-4">↳ Faculty: <span className="font-semibold text-indigo-700 dark:text-indigo-300">{modalPath.facultyDir}/</span></div>
              <div className="pl-8">↳ Lecture: <span className="font-semibold text-teal-700 dark:text-teal-300">{modalPath.lectureDir}/</span></div>
              <div className="pl-12">↳ Video: <span className="font-semibold text-slate-900 dark:text-white">{modalPath.fileName}</span></div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              In the <strong>Python desktop app</strong> (`python_desktop/app.py` / `.exe`), clicking <strong>Show Folder</strong> opens this exact folder directly in Windows Explorer, macOS Finder, or your Linux file manager with the video file highlighted.
            </p>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => copyFolderPath(modalPath.fullPath)}
                className="min-h-[40px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-indigo-700 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Full Path</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

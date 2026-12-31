import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Play,
  Search,
  CheckCircle2,
  PauseCircle,
  ArrowDownToLine,
  BookOpen,
} from 'lucide-react';
import { Course, CourseFilter, DownloadJob, Lecture, PlaybackProgressMap } from '../types';
import { formatBytesMb, formatDuration } from '../utils/hlsParser';

interface CoursesScreenProps {
  courses: Course[];
  downloads: DownloadJob[];
  progressMap: PlaybackProgressMap;
  onPlayLecture: (lectureId: string) => void;
  onConfigureDownload: (course: Course, lecture: Lecture) => void;
  onOpenDownloads: () => void;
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
  onOpenDownloads,
}) => {
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<CourseFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    ee301: true,
    ee304: true,
    ee308: false,
    ee312: false,
  });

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
            placeholder="Filter courses, topics, or instructors..."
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
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {course.instructor} · {course.lectures.length} lectures · {offlineCount} offline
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

                      return (
                        <div
                          key={lecture.id}
                          className="p-4 sm:px-5 flex flex-col gap-3 hover:bg-slate-50/40 dark:hover:bg-slate-900/30 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                Lecture {lecture.number} · {lecture.date} · {formatDuration(lecture.durationSec)}
                              </div>
                              <h3 className="mt-0.5 text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {lecture.title}
                              </h3>
                              {/* Unboxed metadata with typographic separators */}
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                                <span>{lecture.hasDualView ? '2 Views' : '1 View'}</span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.slides.length} Slides</span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.hls.encrypted ? 'AES-128' : 'Clear HLS'}</span>
                                <span aria-hidden="true">·</span>
                                <span>{lecture.chatLog.length} Chat</span>
                              </div>
                            </div>

                            {job?.status === 'completed' && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-300 shrink-0">
                                <CheckCircle2 className="w-4 h-4" />
                                Offline
                              </span>
                            )}
                          </div>

                          {/* Watched progress bar */}
                          {watchedPct > 0 && (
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

                          {/* Action Buttons */}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onPlayLecture(lecture.id)}
                              className="min-h-[42px] px-4 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-indigo-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>{watchedPct > 0 && watchedPct < 98 ? 'Resume' : 'Play'}</span>
                            </button>

                            {!job && (
                              <button
                                type="button"
                                onClick={() => onConfigureDownload(course, lecture)}
                                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download</span>
                              </button>
                            )}

                            {job && job.status === 'downloading' && (
                              <button
                                type="button"
                                onClick={onOpenDownloads}
                                className="min-h-[42px] px-3.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 tabular-nums whitespace-nowrap shrink-0"
                              >
                                <ArrowDownToLine className="w-3.5 h-3.5" />
                                <span>{job.completedSegments}/{job.totalSegments} segs</span>
                              </button>
                            )}

                            {job && (job.status === 'paused' || job.status === 'failed' || job.status === 'queued') && (
                              <button
                                type="button"
                                onClick={onOpenDownloads}
                                className="min-h-[42px] px-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 tabular-nums whitespace-nowrap shrink-0"
                              >
                                <PauseCircle className="w-3.5 h-3.5" />
                                <span>
                                  {job.status === 'failed' ? 'Retry' : job.status === 'queued' ? 'Queued' : 'Paused'} ({job.completedSegments}/{job.totalSegments})
                                </span>
                              </button>
                            )}

                            {job && job.status === 'completed' && (
                              <button
                                type="button"
                                onClick={() => onConfigureDownload(course, lecture)}
                                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                              >
                                {job.quality} · Re-config
                              </button>
                            )}
                          </div>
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
    </div>
  );
};

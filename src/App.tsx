import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  PlayCircle,
  Download,
  Search,
  Settings,
  Smartphone,
  Monitor,
  Sun,
  Moon,
  X,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import {
  AppSettings,
  Course,
  DownloadJob,
  Lecture,
  OutputFormat,
  PlaybackProgressMap,
  QualityTier,
  TabId,
  ToastItem,
  TrackSelection,
} from './types';
import {
  COURSES,
  INITIAL_DOWNLOAD_JOBS,
  INITIAL_PLAYBACK_PROGRESS,
  getLectureById,
} from './data/mockCourses';
import {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  clearAppStorage,
  loadDownloads,
  loadProgress,
  loadSettings,
  saveJson,
} from './utils/storage';
import { estimateDownloadSizeMb } from './utils/ffmpegCommand';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { CoursesScreen } from './components/CoursesScreen';
import { LecturePlayerScreen } from './components/LecturePlayerScreen';
import { DownloadsScreen } from './components/DownloadsScreen';
import { SearchScreen } from './components/SearchScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { QualityPickerSheet } from './components/QualityPickerSheet';
import { PWAInstallButton } from './components/PWAInstallButton';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'player', label: 'Player', icon: PlayCircle },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const isOnline = useOnlineStatus();

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [downloads, setDownloads] = useState<DownloadJob[]>(() => loadDownloads(INITIAL_DOWNLOAD_JOBS));
  const [progressMap, setProgressMap] = useState<PlaybackProgressMap>(() =>
    loadProgress(INITIAL_PLAYBACK_PROGRESS)
  );
  const [activeTab, setActiveTab] = useState<TabId>('courses');
  const [selectedLectureId, setSelectedLectureId] = useState<string>('ee301-l1');
  const [seekTimeOverride, setSeekTimeOverride] = useState<number | null>(null);
  const [pickerTarget, setPickerTarget] = useState<{ course: Course; lecture: Lecture } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = (message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  };

  // Sync Tailwind v4 class-based dark mode
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Persist state in localStorage
  useEffect(() => {
    saveJson(STORAGE_KEYS.SETTINGS, settings);
  }, [settings]);

  useEffect(() => {
    saveJson(STORAGE_KEYS.DOWNLOADS, downloads);
  }, [downloads]);

  useEffect(() => {
    saveJson(STORAGE_KEYS.PROGRESS, progressMap);
  }, [progressMap]);

  // Resumable 120-segment download engine ticker
  useEffect(() => {
    const hasActive = downloads.some((j) => j.status === 'downloading');
    if (!hasActive) return;

    const timer = window.setInterval(() => {
      setDownloads((prev) => {
        let completedOneTitle: string | null = null;
        const next = prev.map((job) => {
          if (job.status !== 'downloading') return job;
          const inc = Math.max(1, Math.round(1 + Math.random() * 2));
          const updatedSegs = Math.min(job.totalSegments, job.completedSegments + inc);
          const speed = Number((2.4 + Math.random() * 2.1).toFixed(1));
          if (updatedSegs >= job.totalSegments) {
            completedOneTitle = `${job.courseCode} · ${job.lectureTitle}`;
            return {
              ...job,
              completedSegments: job.totalSegments,
              status: 'completed' as const,
              speedMbps: 0,
              completedAt: new Date().toISOString(),
              errorReason: undefined,
            };
          }
          return {
            ...job,
            completedSegments: updatedSegs,
            speedMbps: speed,
            errorReason: undefined,
          };
        });

        if (completedOneTitle) {
          pushToast(`Offline ready: ${completedOneTitle}`, 'success');
        }
        return next;
      });
    }, 650);

    return () => window.clearInterval(timer);
  }, [downloads]);

  const activeDownloadCount = useMemo(
    () => downloads.filter((d) => d.status !== 'completed').length,
    [downloads]
  );

  const usedStorageMb = useMemo(
    () =>
      downloads.reduce((acc, d) => {
        if (d.status === 'completed') return acc + d.totalSizeMb;
        return acc + d.totalSizeMb * (d.completedSegments / Math.max(1, d.totalSegments));
      }, 0),
    [downloads]
  );

  const currentSelection = useMemo(() => {
    return getLectureById(selectedLectureId) ?? { course: COURSES[0], lecture: COURSES[0].lectures[0] };
  }, [selectedLectureId]);

  const handlePlayLecture = (lectureId: string, jumpSec?: number) => {
    setSelectedLectureId(lectureId);
    setSeekTimeOverride(jumpSec !== undefined ? jumpSec : null);
    setActiveTab('player');
  };

  const handleConfirmDownload = (
    quality: QualityTier,
    outputFormat: OutputFormat,
    tracks: TrackSelection,
    totalSizeMb: number,
    rawSizeMb: number
  ) => {
    if (!pickerTarget) return;
    const { course, lecture } = pickerTarget;
    setDownloads((prev) => {
      const existing = prev.find((d) => d.lectureId === lecture.id);
      const newJob: DownloadJob = {
        id: existing?.id || `dl-${lecture.id}`,
        lectureId: lecture.id,
        courseId: course.id,
        courseCode: course.code,
        lectureTitle: lecture.title,
        quality,
        outputFormat,
        rawSizeMb,
        tracks,
        totalSegments: 120,
        completedSegments: 0,
        status: 'downloading',
        speedMbps: 3.1,
        totalSizeMb,
        addedAt: new Date().toISOString(),
        durationSec: lecture.durationSec,
        encrypted: lecture.hls.encrypted,
      };
      if (existing) {
        return prev.map((j) => (j.lectureId === lecture.id ? newJob : j));
      }
      return [newJob, ...prev];
    });
    setPickerTarget(null);
    setActiveTab('downloads');
    const extLabel =
      outputFormat === 'mkv-copy'
        ? 'MKV'
        : outputFormat === 'mp4-h264'
        ? 'MP4 H.264'
        : 'MP4 HEVC';
    pushToast(`Queued ${course.code} (${quality} · ${extLabel})`, 'success');
  };

  const handlePauseJob = (id: string) => {
    setDownloads((prev) =>
      prev.map((j) =>
        j.id === id
          ? {
              ...j,
              status: 'paused',
              speedMbps: 0,
              errorReason: `Paused at segment ${j.completedSegments}/${j.totalSegments} — progress saved locally.`,
            }
          : j
      )
    );
  };

  const handleResumeJob = (id: string) => {
    setDownloads((prev) =>
      prev.map((j) =>
        j.id === id
          ? {
              ...j,
              status: 'downloading',
              speedMbps: 3.2,
              errorReason: undefined,
            }
          : j
      )
    );
    pushToast('Resuming segment download', 'info');
  };

  const handleSimulateDrop = (id: string) => {
    setDownloads((prev) =>
      prev.map((j) => {
        if (j.id !== id) return j;
        const safeSeg = Math.max(1, Math.min(j.totalSegments - 1, j.completedSegments));
        return {
          ...j,
          completedSegments: safeSeg,
          status: 'failed',
          speedMbps: 0,
          errorReason: `Simulated Wi-Fi drop at segment ${safeSeg}/${j.totalSegments}. Completed segments preserved — tap Retry to resume from segment ${safeSeg + 1}.`,
        };
      })
    );
    pushToast('Wi-Fi drop simulated — segments preserved', 'warning');
  };

  const handleCancelJob = (id: string) => {
    setDownloads((prev) => prev.filter((j) => j.id !== id));
    pushToast('Download removed from queue', 'info');
  };

  const handleRemoveCompleted = (id: string) => {
    setDownloads((prev) => prev.filter((j) => j.id !== id));
    pushToast('Removed from offline cache', 'info');
  };

  const handlePauseAll = () => {
    setDownloads((prev) =>
      prev.map((j) =>
        j.status === 'downloading'
          ? {
              ...j,
              status: 'paused',
              speedMbps: 0,
              errorReason: `Paused at segment ${j.completedSegments}/${j.totalSegments}.`,
            }
          : j
      )
    );
    pushToast('Paused active downloads', 'info');
  };

  const handleResumeAll = () => {
    setDownloads((prev) =>
      prev.map((j) =>
        j.status !== 'completed'
          ? { ...j, status: 'downloading', speedMbps: 3.0, errorReason: undefined }
          : j
      )
    );
    pushToast('Resumed queued downloads', 'success');
  };

  const handleSimulateBatch = () => {
    const candidates = ['ee304-l4', 'ee308-l1', 'ee312-l2'];
    setDownloads((prev) => {
      const existingIds = new Set(prev.map((j) => j.lectureId));
      const added: DownloadJob[] = [];
      for (const id of candidates) {
        if (existingIds.has(id)) continue;
        const found = getLectureById(id);
        if (!found) continue;
        const tracks: TrackSelection = {
          regularView: true,
          boardView: found.lecture.hasDualView,
          slides: true,
          chatCaptions: true,
        };
        const rawSizeMb = estimateDownloadSizeMb(
          found.lecture.durationSec,
          '1080p',
          tracks,
          found.lecture.hasDualView,
          'mkv-copy'
        );
        added.push({
          id: `dl-${id}`,
          lectureId: id,
          courseId: found.course.id,
          courseCode: found.course.code,
          lectureTitle: found.lecture.title,
          quality: '1080p',
          outputFormat: 'mp4-hevc',
          rawSizeMb,
          tracks,
          totalSegments: 120,
          completedSegments: added.length === 0 ? 18 : 0,
          status: added.length === 0 ? 'downloading' : 'queued',
          speedMbps: added.length === 0 ? 3.4 : 0,
          totalSizeMb: estimateDownloadSizeMb(
            found.lecture.durationSec,
            '1080p',
            tracks,
            found.lecture.hasDualView,
            'mp4-hevc'
          ),
          addedAt: new Date().toISOString(),
          durationSec: found.lecture.durationSec,
          encrypted: found.lecture.hls.encrypted,
        });
      }
      if (added.length === 0) {
        pushToast('Batch lectures are already queued or offline', 'info');
        return prev;
      }
      pushToast(`Added ${added.length} lectures to batch queue`, 'success');
      return [...added, ...prev];
    });
  };

  const handleClearCache = () => {
    setDownloads((prev) => prev.filter((j) => j.status !== 'completed'));
    pushToast('Cleared all completed offline downloads', 'info');
  };

  const handleResetDemoData = () => {
    clearAppStorage();
    setSettings(DEFAULT_SETTINGS);
    setDownloads(INITIAL_DOWNLOAD_JOBS);
    setProgressMap(INITIAL_PLAYBACK_PROGRESS);
    setSelectedLectureId('ee301-l1');
    setSeekTimeOverride(null);
    pushToast('Demo semester data restored', 'success');
  };

  const isPhoneFrame = settings.desktopLayout === 'phone';
  const playerInitialSec =
    seekTimeOverride !== null ? seekTimeOverride : progressMap[currentSelection.lecture.id] || 0;

  const renderScreen = () => {
    switch (activeTab) {
      case 'courses':
        return (
          <CoursesScreen
            courses={COURSES}
            downloads={downloads}
            progressMap={progressMap}
            onPlayLecture={(id) => handlePlayLecture(id)}
            onConfigureDownload={(course, lecture) => setPickerTarget({ course, lecture })}
            onPauseJob={handlePauseJob}
            onResumeJob={handleResumeJob}
            onOpenDownloads={() => setActiveTab('downloads')}
            onToast={pushToast}
          />
        );
      case 'player':
        return (
          <LecturePlayerScreen
            course={currentSelection.course}
            lecture={currentSelection.lecture}
            initialTimeSec={playerInitialSec}
            captionStyle={settings.captionStyle}
            onUpdateCaptionStyle={(captionStyle) => setSettings({ ...settings, captionStyle })}
            onProgressChange={(lecId, sec) =>
              setProgressMap((prev) => ({ ...prev, [lecId]: sec }))
            }
            customMediaUrl={settings.customMediaUrl}
            onUpdateCustomMediaUrl={(customMediaUrl) =>
              setSettings({ ...settings, customMediaUrl })
            }
            onOpenDownloadSheet={(course, lecture) => setPickerTarget({ course, lecture })}
            onToast={pushToast}
          />
        );
      case 'downloads':
        return (
          <DownloadsScreen
            downloads={downloads}
            onPauseJob={handlePauseJob}
            onResumeJob={handleResumeJob}
            onSimulateDrop={handleSimulateDrop}
            onCancelJob={handleCancelJob}
            onRemoveCompleted={handleRemoveCompleted}
            onPauseAll={handlePauseAll}
            onResumeAll={handleResumeAll}
            onSimulateBatch={handleSimulateBatch}
            onPlayOffline={(id) => handlePlayLecture(id)}
            onToast={pushToast}
          />
        );
      case 'search':
        return (
          <SearchScreen
            courses={COURSES}
            onJumpToLecture={(lecId, ts) => handlePlayLecture(lecId, ts)}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            settings={settings}
            usedStorageMb={usedStorageMb}
            onUpdateSettings={setSettings}
            onClearCache={handleClearCache}
            onResetDemoData={handleResetDemoData}
            onToast={pushToast}
          />
        );
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7FB] dark:bg-[#0B1020] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Desktop Top Utility Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/90 dark:bg-[#0F1629]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 px-4 lg:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/icon.svg"
            alt=""
            className="w-7 h-7 rounded-lg shrink-0"
          />
          <h1 className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white truncate whitespace-nowrap">
            imaprtusd dd downlaoder
          </h1>
          {settings.demoMode && settings.showDemoBanner && (
            <button
              type="button"
              onClick={() => setSettings({ ...settings, showDemoBanner: false })}
              title="Dismiss demo mode badge"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 text-[10px] font-semibold tracking-wide text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 transition-colors shrink-0"
            >
              <span>DEMO MODE</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Desktop Phone-Frame vs Full Desktop Switcher */}
          <div className="hidden lg:flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setSettings({ ...settings, desktopLayout: 'phone' })}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                isPhoneFrame
                  ? 'bg-white dark:bg-[#12192B] text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Phone Frame</span>
            </button>
            <button
              type="button"
              onClick={() => setSettings({ ...settings, desktopLayout: 'desktop' })}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                !isPhoneFrame
                  ? 'bg-white dark:bg-[#12192B] text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Desktop View</span>
            </button>
          </div>

          <PWAInstallButton compact />

          <button
            type="button"
            onClick={() =>
              setSettings({
                ...settings,
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            aria-label="Toggle light or dark theme"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#12192B] inline-flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            {settings.theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
          </button>
        </div>
      </header>

      {/* Main Content Layout */}
      {isPhoneFrame ? (
        /* Centered Android Phone Bezel Preview on Desktop */
        <div className="py-4 sm:py-8 px-0 sm:px-4 flex justify-center">
          <div className="w-full sm:w-[412px] sm:rounded-[40px] sm:border-[10px] sm:border-slate-900 dark:sm:border-slate-700 sm:shadow-2xl bg-[#F6F7FB] dark:bg-[#0B1020] overflow-hidden flex flex-col sm:h-[820px] relative">
            {/* Subtle Android speaker notch (desktop bezel only) */}
            <div className="hidden sm:flex items-center justify-center h-6 bg-slate-900 dark:bg-slate-700 shrink-0">
              <div className="w-16 h-1 rounded-full bg-slate-700 dark:bg-slate-500" />
            </div>

            {settings.demoMode && settings.showDemoBanner && (
              <div className="sm:hidden px-4 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 border-b border-indigo-100 dark:border-indigo-900 flex items-center justify-between text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                <span>DEMO MODE · Offline semester dataset</span>
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, showDemoBanner: false })}
                  aria-label="Dismiss demo notice"
                  className="p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <main className="flex-1 overflow-y-auto nice-scroll px-3.5 py-4 pb-24 sm:pb-5">
              {renderScreen()}
            </main>

            {/* Bottom Navigation inside Phone Frame */}
            <nav
              aria-label="Primary navigation"
              className="fixed sm:static bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0F1629]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16 pb-safe shrink-0"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                      active
                        ? 'text-indigo-700 dark:text-indigo-300'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <div
                      className={`px-3 py-1 rounded-full transition-colors ${
                        active ? 'bg-indigo-100 dark:bg-indigo-950/90' : ''
                      }`}
                    >
                      <Icon className="w-[18px] h-[18px]" />
                    </div>
                    <span className="text-[10px] font-medium leading-none">{item.label}</span>
                    {item.id === 'downloads' && activeDownloadCount > 0 && (
                      <span className="absolute top-1.5 right-[22%] min-w-[16px] h-4 px-1 rounded-full bg-teal-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                        {activeDownloadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      ) : (
        /* Full Responsive Desktop Sidebar + Mobile Bottom Nav */
        <div className="max-w-7xl mx-auto flex min-h-[calc(100vh-3.5rem)]">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:flex flex-col w-60 shrink-0 border-r border-slate-200/80 dark:border-slate-800/80 p-4 gap-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[44px] px-3.5 rounded-2xl flex items-center justify-between gap-2 text-sm font-medium transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'downloads' && activeDownloadCount > 0 && (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                      }`}
                    >
                      {activeDownloadCount}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="mt-auto pt-4 border-t border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1.5 px-2">
              <div className="font-semibold text-slate-700 dark:text-slate-300">Active Lecture</div>
              <div className="truncate">{currentSelection.course.code} · {currentSelection.lecture.title}</div>
              <button
                type="button"
                onClick={() => setActiveTab('player')}
                className="text-indigo-700 dark:text-indigo-300 font-medium hover:underline"
              >
                Open Player →
              </button>
            </div>
          </aside>

          {/* Main Workspace */}
          <div className="flex-1 min-w-0 flex flex-col">
            {settings.demoMode && settings.showDemoBanner && (
              <div className="sm:hidden px-4 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 border-b border-indigo-100 dark:border-indigo-900 flex items-center justify-between text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                <span>DEMO MODE · Offline semester dataset</span>
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, showDemoBanner: false })}
                  aria-label="Dismiss demo notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <main className="flex-1 px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:pb-8 max-w-5xl w-full mx-auto">
              {renderScreen()}
            </main>
          </div>

          {/* Mobile 5-Tab Bottom Navigation Bar */}
          <nav
            aria-label="Primary mobile navigation"
            className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#0F1629]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16 pb-safe"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                    active
                      ? 'text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <div
                    className={`px-3 py-1 rounded-full transition-colors ${
                      active ? 'bg-indigo-100 dark:bg-indigo-950/90' : ''
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                  </div>
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                  {item.id === 'downloads' && activeDownloadCount > 0 && (
                    <span className="absolute top-1.5 right-[22%] min-w-[16px] h-4 px-1 rounded-full bg-teal-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {activeDownloadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 lg:bottom-5 left-4 z-50 inline-flex items-center gap-2 rounded-xl bg-amber-600 text-white px-3.5 py-2 text-xs font-medium shadow-lg">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline Mode — cached lectures &amp; data active</span>
        </div>
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl px-3.5 py-2.5 shadow-lg border text-xs font-medium flex items-center gap-2 animate-sheet-up ${
                t.tone === 'success'
                  ? 'bg-teal-700 text-white border-teal-600'
                  : t.tone === 'warning'
                  ? 'bg-amber-600 text-white border-amber-500'
                  : 'bg-slate-900 text-white border-slate-700'
              }`}
            >
              {t.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : t.tone === 'warning' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <Info className="w-4 h-4 shrink-0" />
              )}
              <span>{t.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Quality & Track Picker Bottom Sheet */}
      <QualityPickerSheet
        open={!!pickerTarget}
        onClose={() => setPickerTarget(null)}
        course={pickerTarget?.course ?? null}
        lecture={pickerTarget?.lecture ?? null}
        freeStorageMb={settings.simulatedFreeStorageMb}
        usedStorageMb={usedStorageMb}
        onConfirm={handleConfirmDownload}
      />
    </div>
  );
}

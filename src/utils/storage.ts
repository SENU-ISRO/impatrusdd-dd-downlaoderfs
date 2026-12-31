import { AppSettings, DownloadJob, PlaybackProgressMap } from '../types';

export const STORAGE_KEYS = {
  SETTINGS: 'impartus_dd_settings_v1',
  DOWNLOADS: 'impartus_dd_downloads_v1',
  PROGRESS: 'impartus_dd_progress_v1',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  demoMode: true,
  showDemoBanner: true,
  theme: 'light',
  desktopLayout: 'desktop',
  simulatedFreeStorageMb: 4800,
  captionStyle: {
    enabled: true,
    fontSize: 'md',
    opacity: 0.78,
    color: '#FFFFFF',
  },
  serverConfig: {
    baseUrl: 'https://campus-lectures.example.edu/api',
    corsProxyUrl: '',
    userAgent: 'ImpartusOfflineClient/1.0 (Android 14; Mobile)',
    referer: 'https://campus-lectures.example.edu/',
    authToken: '',
  },
  customMediaUrl: '',
};

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadSettings(): AppSettings {
  const stored = loadJson<Partial<AppSettings>>(STORAGE_KEYS.SETTINGS, {});
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    captionStyle: {
      ...DEFAULT_SETTINGS.captionStyle,
      ...(stored.captionStyle ?? {}),
    },
    serverConfig: {
      ...DEFAULT_SETTINGS.serverConfig,
      ...(stored.serverConfig ?? {}),
    },
  };
}

export function loadDownloads(seed: DownloadJob[]): DownloadJob[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.DOWNLOADS);
    if (!raw) return seed;
    const parsed = JSON.parse(raw) as DownloadJob[];
    return Array.isArray(parsed) ? parsed : seed;
  } catch {
    return seed;
  }
}

export function loadProgress(seed: PlaybackProgressMap): PlaybackProgressMap {
  return loadJson<PlaybackProgressMap>(STORAGE_KEYS.PROGRESS, seed);
}

export function clearAppStorage(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.SETTINGS);
    window.localStorage.removeItem(STORAGE_KEYS.DOWNLOADS);
    window.localStorage.removeItem(STORAGE_KEYS.PROGRESS);
  } catch {
    // Ignore
  }
}

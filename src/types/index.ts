export type TabId = 'courses' | 'player' | 'downloads' | 'search' | 'settings';

export type QualityTier = '360p' | '720p' | '1080p';

export type ViewMode = 'regular' | 'board' | 'split' | 'pip';

export type OutputFormat = 'mp4-hevc' | 'mp4-h264' | 'mkv-copy';

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'failed' | 'completed';

export type CourseFilter = 'all' | 'offline' | 'slides' | 'dual';

export type SearchFilter = 'all' | 'chat' | 'slides' | 'lectures';

export interface ChatMessage {
  id: string;
  timestampSec: number;
  author: string;
  role: 'student' | 'professor' | 'ta';
  text: string;
}

export interface SlideItem {
  id: string;
  pageNumber: number;
  timestampSec: number;
  title: string;
  bullets: string[];
  equation: string;
  diagramType: 'waveform' | 'bode' | 'circuit' | 'phasor' | 'nyquist' | 'block' | 'transformer' | 'torque';
}

export interface HlsVariantInfo {
  quality: QualityTier;
  label: string;
  resolution: string;
  bandwidthBps: number;
  codecs: string;
  uri: string;
}

export interface HlsManifest {
  masterUri: string;
  masterPlaylist: string;
  sampleMediaPlaylist: string;
  variants: HlsVariantInfo[];
  encrypted: boolean;
  encryptionMethod: 'AES-128' | 'NONE';
  keyUri?: string;
  explicitIv?: string;
  mediaSequence: number;
  targetDurationSec: number;
  segmentCount: number;
}

export interface Lecture {
  id: string;
  courseId: string;
  number: number;
  title: string;
  date: string;
  durationSec: number;
  hasDualView: boolean;
  instructorNote: string;
  topicTags: string[];
  slides: SlideItem[];
  chatLog: ChatMessage[];
  hls: HlsManifest;
  accentTone: 'indigo' | 'teal' | 'slate' | 'sky';
}

export interface Course {
  id: string;
  code: string;
  title: string;
  instructor: string;
  semester: string;
  department: string;
  credits: number;
  accent: 'indigo' | 'teal' | 'blue' | 'cyan';
  lectures: Lecture[];
}

export interface TrackSelection {
  regularView: boolean;
  boardView: boolean;
  slides: boolean;
  chatCaptions: boolean;
}

export interface DownloadJob {
  id: string;
  lectureId: string;
  courseId: string;
  courseCode: string;
  lectureTitle: string;
  quality: QualityTier;
  outputFormat?: OutputFormat;
  rawSizeMb?: number;
  tracks: TrackSelection;
  totalSegments: number;
  completedSegments: number;
  status: DownloadStatus;
  speedMbps: number;
  totalSizeMb: number;
  addedAt: string;
  completedAt?: string;
  errorReason?: string;
  durationSec: number;
  encrypted: boolean;
}

export interface CaptionStyle {
  enabled: boolean;
  fontSize: 'sm' | 'md' | 'lg';
  opacity: number; // 0.45 to 0.95
  color: '#FFFFFF' | '#FEF08A' | '#A7F3D0' | '#E0E7FF';
}

export interface ServerConfig {
  baseUrl: string;
  corsProxyUrl: string;
  userAgent: string;
  referer: string;
  authToken: string;
  loginId?: string;
  rememberLoginId?: boolean;
}

export interface AppSettings {
  demoMode: boolean;
  showDemoBanner: boolean;
  theme: 'light' | 'dark';
  desktopLayout: 'phone' | 'desktop';
  simulatedFreeStorageMb: number;
  captionStyle: CaptionStyle;
  serverConfig: ServerConfig;
  customMediaUrl: string;
}

export interface ParsedHlsVariant {
  bandwidth: number;
  averageBandwidth?: number;
  resolution: string;
  codecs: string;
  frameRate?: string;
  uri: string;
}

export interface ParsedHlsKey {
  method: string;
  uri?: string;
  explicitIv?: string;
  effectiveIvHex?: string;
  ivSource: 'explicit' | 'derived-rfc8216' | 'none';
}

export interface ParsedHlsSegment {
  index: number;
  durationSec: number;
  uri: string;
  sequenceNumber: number;
}

export interface ParsedHlsResult {
  type: 'master' | 'media' | 'unknown';
  version?: number;
  targetDurationSec?: number;
  mediaSequence: number;
  isEndList: boolean;
  variants: ParsedHlsVariant[];
  segments: ParsedHlsSegment[];
  totalDurationSec: number;
  estimatedSizeMb: number;
  key?: ParsedHlsKey;
  warnings: string[];
}

export interface PlaybackProgressMap {
  [lectureId: string]: number; // seconds watched
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning';
}

export type DownloadStatus =
  | 'queued'
  | 'probing'
  | 'downloading'
  | 'paused'
  | 'merging'
  | 'completed'
  | 'error'
  | 'canceled';

export type SegmentStatus =
  | 'pending'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'error';

export type DownloadCategoryId =
  | 'compressed'
  | 'documents'
  | 'music'
  | 'programs'
  | 'video'
  | 'general';

export type BrowserId =
  | 'chrome'
  | 'edge'
  | 'firefox'
  | 'opera'
  | 'opera-gx'
  | 'brave';

export interface DetectedBrowser {
  id: BrowserId;
  name: string;
  installed: boolean;
  executablePath: string | null;
  extensionsUrl: string;
}

export type DuplicatePolicy = 'rename' | 'overwrite' | 'skip';

export interface CategoryRule {
  id: DownloadCategoryId;
  name: string;
  extensions: string[];
  subFolder: string;
}

export interface DownloadAuth {
  username: string;
  password: string;
}

export interface DownloadSegment {
  index: number;
  start: number;
  end: number;
  downloaded: number;
  status: SegmentStatus;
  tempFilePath: string;
  error?: string;
}

export interface DownloadOptions {
  url: string;
  fileName?: string;
  destinationDir?: string;
  tempDir?: string;
  connections?: number;
  auth?: DownloadAuth;
  userAgent?: string;
  headers?: Record<string, string>;
  description?: string;
  maxRetries?: number;
  retryDelayMs?: number;
  requestTimeoutMs?: number;
  category?: DownloadCategoryId;
  duplicatePolicy?: DuplicatePolicy;
}

export interface RemoteFileInfo {
  finalUrl: string;
  fileName: string;
  totalSize: number | null;
  acceptRanges: boolean;
  mimeType?: string;
  etag?: string;
  lastModified?: string;
}

export interface DownloadProgress {
  id: string;
  fileName: string;
  status: DownloadStatus;
  totalSize: number | null;
  downloadedBytes: number;
  percent: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  activeConnections: number;
  segments: ReadonlyArray<{
    index: number;
    start: number;
    end: number;
    downloaded: number;
    status: SegmentStatus;
  }>;
}

export interface DownloadRecord {
  id: string;
  url: string;
  finalUrl: string;
  fileName: string;
  category: DownloadCategoryId;
  autoCategory?: boolean;
  destinationDir: string;
  autoDestinationDir?: boolean;
  destinationPath: string;
  tempDir: string;
  totalSize: number | null;
  downloadedBytes: number;
  acceptRanges: boolean;
  isHls?: boolean;
  status: DownloadStatus;
  connections: number;
  segments: DownloadSegment[];
  auth?: DownloadAuth;
  userAgent?: string;
  headers?: Record<string, string>;
  description?: string;
  etag?: string;
  lastModified?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export type QueueCompleteAction = 'none' | 'notify' | 'sleep' | 'shutdown';

export type ProxyProtocol = 'http' | 'https' | 'socks5';

export interface ProxyConfig {
  mode: 'none' | 'manual';
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username?: string;
  password?: string;
  bypassList: string[];
}

export interface ScheduleConfig {
  enabled: boolean;
  startTime: string; // HH:MM
  stopEnabled: boolean;
  stopTime: string; // HH:MM
  onQueueCompleteAction: QueueCompleteAction;
}

export interface EngineConfig {
  defaultDownloadDir: string;
  tempDir: string;
  defaultConnections: number;
  maxConcurrentDownloads: number;
  maxSpeedBytesPerSec: number;
  autoBandwidth: boolean;
  userAgent: string;
  maxRetries: number;
  retryDelayMs: number;
  requestTimeoutMs: number;
  minSegmentSizeBytes: number;
  duplicatePolicy: DuplicatePolicy;
  monitorClipboard: boolean;
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  enableBrowserIntegration: boolean;
  browserBridgePort: number;
  enabledBrowsers: Record<BrowserId, boolean>;
  schedule: ScheduleConfig;
  proxy: ProxyConfig;
  categories: CategoryRule[];
}

import { contextBridge, ipcRenderer } from 'electron';
import {
  BrowserId,
  DetectedBrowser,
  DownloadOptions,
  DownloadProgress,
  DownloadRecord,
  DownloadStatus,
  EngineConfig,
} from '../core/types';

export interface MdmApi {
  listDownloads: () => Promise<DownloadRecord[]>;
  getAllProgress: () => Promise<Record<string, DownloadProgress>>;
  addDownload: (options: DownloadOptions, startNow?: boolean) => Promise<DownloadRecord>;
  startDownload: (id: string) => Promise<DownloadRecord>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<DownloadRecord>;
  refreshDownloadUrl: (id: string, newUrl: string, resumeAfter?: boolean) => Promise<DownloadRecord>;
  computeChecksums: (filePath: string) => Promise<{ md5: string; sha256: string; size: number }>;
  pauseAll: () => Promise<void>;
  removeDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  startQueue: () => Promise<void>;
  stopQueue: () => Promise<void>;
  isQueueRunning: () => Promise<boolean>;
  getConfig: () => Promise<EngineConfig>;
  saveConfig: (partial: Partial<EngineConfig>) => Promise<EngineConfig>;
  detectBrowsers: () => Promise<DetectedBrowser[]>;
  openBrowserExtensionSetup: (browserId: BrowserId) => Promise<{
    launched: boolean;
    extensionDir: string;
    extensionsUrl: string;
  }>;
  copyExtensionPath: () => Promise<string>;
  selectFolder: (defaultPath?: string) => Promise<string | null>;
  openFolder: (targetPath: string) => Promise<void>;
  openFile: (filePath: string) => Promise<void>;
  cancelShutdown: () => Promise<void>;
  onTaskAdded: (cb: (record: DownloadRecord) => void) => () => void;
  onTaskProgress: (cb: (progress: DownloadProgress) => void) => () => void;
  onTaskStatus: (cb: (payload: { status: DownloadStatus; record: DownloadRecord }) => void) => () => void;
  onTaskCompleted: (cb: (record: DownloadRecord) => void) => () => void;
  onTaskError: (cb: (payload: { message: string; record: DownloadRecord }) => void) => () => void;
  onTaskRemoved: (cb: (id: string) => void) => () => void;
  onQueueState: (cb: (running: boolean) => void) => () => void;
  onBandwidthLimit: (cb: (payload: { limitBytesPerSec: number; auto: boolean }) => void) => () => void;
  onOpenAddUrl: (cb: (url: string) => void) => () => void;
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: MdmApi = {
  listDownloads: () => ipcRenderer.invoke('mdm:list-downloads'),
  getAllProgress: () => ipcRenderer.invoke('mdm:get-all-progress'),
  addDownload: (options, startNow = true) => ipcRenderer.invoke('mdm:add-download', options, startNow),
  startDownload: (id) => ipcRenderer.invoke('mdm:start-download', id),
  pauseDownload: (id) => ipcRenderer.invoke('mdm:pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('mdm:resume-download', id),
  refreshDownloadUrl: (id, newUrl, resumeAfter = true) =>
    ipcRenderer.invoke('mdm:refresh-url', id, newUrl, resumeAfter),
  computeChecksums: (filePath) => ipcRenderer.invoke('mdm:compute-checksums', filePath),
  pauseAll: () => ipcRenderer.invoke('mdm:pause-all'),
  removeDownload: (id, deleteFile = false) => ipcRenderer.invoke('mdm:remove-download', id, deleteFile),
  startQueue: () => ipcRenderer.invoke('mdm:start-queue'),
  stopQueue: () => ipcRenderer.invoke('mdm:stop-queue'),
  isQueueRunning: () => ipcRenderer.invoke('mdm:is-queue-running'),
  getConfig: () => ipcRenderer.invoke('mdm:get-config'),
  saveConfig: (partial) => ipcRenderer.invoke('mdm:save-config', partial),
  detectBrowsers: () => ipcRenderer.invoke('mdm:detect-browsers'),
  openBrowserExtensionSetup: (browserId) =>
    ipcRenderer.invoke('mdm:open-browser-extension-setup', browserId),
  copyExtensionPath: () => ipcRenderer.invoke('mdm:copy-extension-path'),
  selectFolder: (defaultPath) => ipcRenderer.invoke('mdm:select-folder', defaultPath),
  openFolder: (targetPath) => ipcRenderer.invoke('mdm:open-folder', targetPath),
  openFile: (filePath) => ipcRenderer.invoke('mdm:open-file', filePath),
  cancelShutdown: () => ipcRenderer.invoke('mdm:cancel-shutdown'),
  onTaskAdded: (cb) => subscribe('mdm:event:task-added', cb),
  onTaskProgress: (cb) => subscribe('mdm:event:task-progress', cb),
  onTaskStatus: (cb) => subscribe('mdm:event:task-status', cb),
  onTaskCompleted: (cb) => subscribe('mdm:event:task-completed', cb),
  onTaskError: (cb) => subscribe('mdm:event:task-error', cb),
  onTaskRemoved: (cb) => subscribe('mdm:event:task-removed', cb),
  onQueueState: (cb) => subscribe('mdm:event:queue-state', cb),
  onBandwidthLimit: (cb) => subscribe('mdm:event:bandwidth-limit', cb),
  onOpenAddUrl: (cb) => subscribe('mdm:event:open-add-url', cb),
};

contextBridge.exposeInMainWorld('mdmApi', api);

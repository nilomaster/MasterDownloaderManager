import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AdaptiveBandwidthController } from './adaptiveBandwidth';
import { DEFAULT_CATEGORIES, resolveCategoryByFileName, resolveCategoryFolder } from './categories';
import { DownloadTask } from './downloadTask';
import { MetadataStore } from './metadataStore';
import { TokenBucketLimiter } from './rateLimiter';
import {
  DownloadCategoryId,
  DownloadOptions,
  DownloadProgress,
  DownloadRecord,
  DownloadStatus,
  EngineConfig,
} from './types';
import { sanitizeFileName } from './utils';

export interface DownloadEngineEvents {
  'task-added': (record: DownloadRecord) => void;
  'task-progress': (progress: DownloadProgress) => void;
  'task-status': (status: DownloadStatus, record: DownloadRecord) => void;
  'task-completed': (record: DownloadRecord) => void;
  'task-error': (error: Error, record: DownloadRecord) => void;
  'task-removed': (id: string) => void;
  'queue-state': (running: boolean) => void;
  'queue-completed': () => void;
  'bandwidth-limit': (payload: { limitBytesPerSec: number; auto: boolean }) => void;
}

export function createDefaultConfig(overrides: Partial<EngineConfig> = {}): EngineConfig {
  const baseDownloadDir = overrides.defaultDownloadDir ?? path.join(os.homedir(), 'Downloads', 'MasterDownloader');
  const tempDir = overrides.tempDir ?? path.join(baseDownloadDir, '.mdm-temp');

  return {
    defaultDownloadDir: baseDownloadDir,
    tempDir,
    defaultConnections: overrides.defaultConnections ?? 8,
    maxConcurrentDownloads: overrides.maxConcurrentDownloads ?? 3,
    maxSpeedBytesPerSec: overrides.maxSpeedBytesPerSec ?? 0,
    autoBandwidth: overrides.autoBandwidth ?? false,
    userAgent: overrides.userAgent ?? 'MasterDownloaderManager/0.1 (Windows NT 10.0; Win64; x64)',
    maxRetries: overrides.maxRetries ?? 3,
    retryDelayMs: overrides.retryDelayMs ?? 1000,
    requestTimeoutMs: overrides.requestTimeoutMs ?? 30000,
    minSegmentSizeBytes: overrides.minSegmentSizeBytes ?? 256 * 1024,
    duplicatePolicy: overrides.duplicatePolicy ?? 'rename',
    monitorClipboard: overrides.monitorClipboard ?? true,
    minimizeToTray: overrides.minimizeToTray ?? true,
    launchAtStartup: overrides.launchAtStartup ?? false,
    enableBrowserIntegration: overrides.enableBrowserIntegration ?? true,
    browserBridgePort: overrides.browserBridgePort ?? 45821,
    enabledBrowsers: overrides.enabledBrowsers ?? {
      chrome: true,
      edge: true,
      firefox: true,
      opera: true,
      'opera-gx': true,
      brave: true,
    },
    schedule: {
      enabled: false,
      startTime: '23:00',
      stopEnabled: false,
      stopTime: '06:00',
      onQueueCompleteAction: 'none',
      ...(overrides.schedule ?? {}),
    },
    proxy: {
      mode: 'none',
      protocol: 'http',
      host: '',
      port: 8080,
      username: '',
      password: '',
      bypassList: ['localhost', '127.0.0.1'],
      ...(overrides.proxy ?? {}),
    },
    categories: overrides.categories ?? DEFAULT_CATEGORIES,
  };
}

export class DownloadEngine extends EventEmitter {
  private readonly config: EngineConfig;
  private readonly store: MetadataStore;
  private readonly rateLimiter: TokenBucketLimiter;
  private readonly adaptiveBandwidth: AdaptiveBandwidthController;
  private readonly tasks = new Map<string, DownloadTask>();
  private readonly order: string[] = [];
  private readonly activeIds = new Set<string>();
  private queueRunning = false;
  private queueHadWork = false;

  constructor(configOverrides: Partial<EngineConfig> = {}) {
    super();
    this.config = createDefaultConfig(configOverrides);
    this.store = new MetadataStore(this.config.tempDir);
    this.rateLimiter = new TokenBucketLimiter(this.config.maxSpeedBytesPerSec);
    this.adaptiveBandwidth = new AdaptiveBandwidthController({
      getCurrentSpeedBytesPerSec: () => {
        let sum = 0;
        for (const id of this.activeIds) {
          sum += this.tasks.get(id)?.getProgress().speedBytesPerSec ?? 0;
        }
        return sum;
      },
      hasActiveDownloads: () => this.activeIds.size > 0,
      onLimitChanged: (limit) => {
        if (this.config.maxSpeedBytesPerSec <= 0 && this.config.autoBandwidth) {
          this.rateLimiter.setRate(limit);
          this.emit('bandwidth-limit', { limitBytesPerSec: limit, auto: true });
        }
      },
    });
  }

  setSpeedLimit(bytesPerSec: number): void {
    const normalized = Math.max(0, Math.round(bytesPerSec));
    this.config.maxSpeedBytesPerSec = normalized;
    if (normalized > 0) {
      this.adaptiveBandwidth.setEnabled(false);
      this.rateLimiter.setRate(normalized);
      this.emit('bandwidth-limit', { limitBytesPerSec: normalized, auto: false });
    } else {
      this.rateLimiter.setRate(0);
      this.adaptiveBandwidth.setEnabled(this.config.autoBandwidth);
      this.emit('bandwidth-limit', {
        limitBytesPerSec: this.adaptiveBandwidth.getCurrentLimit(),
        auto: this.config.autoBandwidth,
      });
    }
  }

  setAutoBandwidth(enabled: boolean): void {
    this.config.autoBandwidth = enabled;
    if (this.config.maxSpeedBytesPerSec <= 0) {
      this.adaptiveBandwidth.setEnabled(enabled);
      this.emit('bandwidth-limit', {
        limitBytesPerSec: enabled ? this.adaptiveBandwidth.getCurrentLimit() : 0,
        auto: enabled,
      });
    }
  }

  getSpeedLimit(): number {
    return this.rateLimiter.getRate();
  }

  updateProxyConfig(proxy: EngineConfig['proxy']): void {
    this.config.proxy = {
      ...proxy,
      bypassList: [...proxy.bypassList],
    };
  }

  destroy(): void {
    this.adaptiveBandwidth.stop();
  }

  override on<K extends keyof DownloadEngineEvents>(
    event: K,
    listener: DownloadEngineEvents[K]
  ): this {
    return super.on(event, listener);
  }

  override emit<K extends keyof DownloadEngineEvents>(
    event: K,
    ...args: Parameters<DownloadEngineEvents[K]>
  ): boolean {
    return super.emit(event, ...args);
  }

  getConfig(): EngineConfig {
    return {
      ...this.config,
      categories: this.config.categories.map((c) => ({ ...c, extensions: [...c.extensions] })),
    };
  }

  async init(): Promise<void> {
    await fs.mkdir(this.config.defaultDownloadDir, { recursive: true });
    await fs.mkdir(this.config.tempDir, { recursive: true });

    const saved = await this.store.loadAllRecords();
    for (const record of saved) {
      // Any task that was mid-flight before process exit becomes paused so it can resume cleanly
      if (record.status === 'downloading' || record.status === 'probing' || record.status === 'merging') {
        record.status = 'paused';
        record.updatedAt = new Date().toISOString();
        await this.store.saveRecord(record);
      }

      const task = this.createTaskInstance(record);
      this.tasks.set(record.id, task);
      this.order.push(record.id);
    }

    if (this.config.maxSpeedBytesPerSec <= 0 && this.config.autoBandwidth) {
      this.adaptiveBandwidth.setEnabled(true);
    }
  }

  async addDownload(options: DownloadOptions, startNow = true): Promise<DownloadRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const initialName = options.fileName ? sanitizeFileName(options.fileName) : '';
    const category: DownloadCategoryId =
      options.category ??
      (initialName
        ? resolveCategoryByFileName(initialName, this.config.categories).id
        : 'general');

    const destinationDir =
      options.destinationDir ??
      resolveCategoryFolder(this.config.defaultDownloadDir, category, this.config.categories);
    const tempDir = options.tempDir ?? this.config.tempDir;

    const record: DownloadRecord = {
      id,
      url: options.url,
      finalUrl: options.url,
      fileName: initialName,
      category,
      autoCategory: !options.category,
      destinationDir,
      autoDestinationDir: !options.destinationDir,
      destinationPath: initialName ? path.join(destinationDir, initialName) : '',
      tempDir,
      totalSize: null,
      downloadedBytes: 0,
      acceptRanges: false,
      status: 'queued',
      connections: options.connections ?? this.config.defaultConnections,
      segments: [],
      auth: options.auth,
      userAgent: options.userAgent ?? this.config.userAgent,
      headers: options.headers,
      description: options.description,
      createdAt: now,
      updatedAt: now,
    };

    const task = this.createTaskInstance(record, {
      maxRetries: options.maxRetries,
      retryDelayMs: options.retryDelayMs,
      requestTimeoutMs: options.requestTimeoutMs,
    });

    this.tasks.set(id, task);
    this.order.push(id);
    await this.store.saveRecord(record);
    await this.store.saveQueueOrder(this.order);
    this.emit('task-added', task.getRecord());

    if (startNow) {
      this.launchTask(id);
    }

    return task.getRecord();
  }

  async startDownload(id: string): Promise<DownloadRecord> {
    const task = this.requireTask(id);
    const current = task.getRecord();
    if (current.status === 'completed') {
      return current;
    }

    this.launchTask(id);
    return task.getRecord();
  }

  async waitForDownload(id: string): Promise<DownloadRecord> {
    const task = this.requireTask(id);
    const current = task.getRecord();
    if (current.status === 'completed') {
      return current;
    }
    if (current.status === 'error') {
      throw new Error(current.error ?? 'Download failed');
    }

    return new Promise<DownloadRecord>((resolve, reject) => {
      const onCompleted = (rec: DownloadRecord) => {
        cleanup();
        resolve(rec);
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onStatus = (status: DownloadStatus, rec: DownloadRecord) => {
        if (status === 'canceled') {
          cleanup();
          resolve(rec);
        }
      };
      const cleanup = () => {
        task.off('completed', onCompleted);
        task.off('error', onError);
        task.off('status', onStatus);
      };

      task.on('completed', onCompleted);
      task.on('error', onError);
      task.on('status', onStatus);
    });
  }

  async pauseDownload(id: string): Promise<void> {
    const task = this.requireTask(id);
    await task.pause();
    this.activeIds.delete(id);
    this.pumpQueue();
  }

  async resumeDownload(id: string): Promise<DownloadRecord> {
    return this.startDownload(id);
  }

  async updateDownloadUrl(
    id: string,
    newUrl: string,
    resumeAfter = true
  ): Promise<DownloadRecord> {
    const task = this.requireTask(id);
    const updated = await task.updateUrl(newUrl);
    if (resumeAfter) {
      return this.startDownload(id);
    }
    return updated;
  }

  async cancelDownload(id: string, removePartialFiles = true): Promise<void> {
    const task = this.requireTask(id);
    await task.cancel(removePartialFiles);
    this.activeIds.delete(id);
    this.pumpQueue();
  }

  async removeDownload(id: string, deleteDestinationFile = false): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) {
      return;
    }

    const record = task.getRecord();
    if (record.status === 'downloading' || record.status === 'probing' || record.status === 'merging') {
      await task.cancel(true);
    } else if (record.status !== 'completed') {
      await task.cancel(true);
    }

    if (deleteDestinationFile && record.destinationPath) {
      await fs.rm(record.destinationPath, { force: true }).catch(() => undefined);
    }

    this.activeIds.delete(id);
    this.tasks.delete(id);
    const idx = this.order.indexOf(id);
    if (idx !== -1) {
      this.order.splice(idx, 1);
    }

    await this.store.deleteRecord(id);
    await this.store.saveQueueOrder(this.order);
    this.emit('task-removed', id);
    this.pumpQueue();
  }

  startQueue(): void {
    if (!this.queueRunning) {
      this.queueRunning = true;
      this.emit('queue-state', true);
    }
    this.pumpQueue();
  }

  async stopQueue(): Promise<void> {
    if (this.queueRunning) {
      this.queueRunning = false;
      this.emit('queue-state', false);
    }

    const runningIds = [...this.activeIds];
    await Promise.all(runningIds.map((id) => this.pauseDownload(id)));
  }

  isQueueRunning(): boolean {
    return this.queueRunning;
  }

  getDownload(id: string): DownloadRecord | null {
    return this.tasks.get(id)?.getRecord() ?? null;
  }

  getProgress(id: string): DownloadProgress | null {
    return this.tasks.get(id)?.getProgress() ?? null;
  }

  listDownloads(filter?: {
    category?: DownloadCategoryId;
    status?: DownloadStatus;
    incompleteOnly?: boolean;
    completedOnly?: boolean;
  }): DownloadRecord[] {
    const items = this.order
      .map((id) => this.tasks.get(id)?.getRecord())
      .filter((r): r is DownloadRecord => Boolean(r));

    if (!filter) {
      return items;
    }

    return items.filter((item) => {
      if (filter.category && item.category !== filter.category) {
        return false;
      }
      if (filter.status && item.status !== filter.status) {
        return false;
      }
      if (filter.incompleteOnly && item.status === 'completed') {
        return false;
      }
      if (filter.completedOnly && item.status !== 'completed') {
        return false;
      }
      return true;
    });
  }

  private launchTask(id: string): void {
    const task = this.tasks.get(id);
    if (!task) {
      return;
    }

    if (this.activeIds.has(id)) {
      return;
    }

    this.activeIds.add(id);
    task
      .start()
      .catch(() => undefined)
      .finally(() => {
        this.activeIds.delete(id);
        this.pumpQueue();
      });
  }

  private pumpQueue(): void {
    if (!this.queueRunning) {
      return;
    }

    while (this.activeIds.size < this.config.maxConcurrentDownloads) {
      const nextId = this.order.find((id) => {
        if (this.activeIds.has(id)) {
          return false;
        }
        const status = this.tasks.get(id)?.getRecord().status;
        return status === 'queued';
      });

      if (!nextId) {
        break;
      }

      this.queueHadWork = true;
      this.launchTask(nextId);
    }

    if (this.activeIds.size === 0 && this.queueHadWork) {
      this.queueHadWork = false;
      this.queueRunning = false;
      this.emit('queue-state', false);
      this.emit('queue-completed');
    }
  }

  private createTaskInstance(
    record: DownloadRecord,
    overrides?: { maxRetries?: number; retryDelayMs?: number; requestTimeoutMs?: number }
  ): DownloadTask {
    const task = new DownloadTask(record, this.config, this.store, {
      ...overrides,
      rateLimiter: this.rateLimiter,
    });

    task.on('progress', (progress) => {
      this.emit('task-progress', progress);
    });
    task.on('status', (status, updated) => {
      this.emit('task-status', status, updated);
    });
    task.on('completed', (completed) => {
      this.emit('task-completed', completed);
    });
    task.on('error', (err, failed) => {
      this.emit('task-error', err, failed);
    });

    return task;
  }

  private requireTask(id: string): DownloadTask {
    const task = this.tasks.get(id);
    if (!task) {
      throw new Error(`Download task not found: ${id}`);
    }
    return task;
  }
}

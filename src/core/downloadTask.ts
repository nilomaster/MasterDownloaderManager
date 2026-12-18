import { EventEmitter } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolveCategoryByFileName, resolveCategoryFolder } from './categories';
import { downloadHlsStream, isHlsUrlOrMime } from './hlsDownloader';
import { probeRemoteFile } from './httpProbe';
import { MetadataStore } from './metadataStore';
import { createProxyDispatcher } from './proxyDispatcher';
import { TokenBucketLimiter } from './rateLimiter';
import {
  DownloadProgress,
  DownloadRecord,
  DownloadSegment,
  DownloadStatus,
  EngineConfig,
} from './types';
import { buildRequestHeaders, resolveDestinationPath, sanitizeFileName, sleep } from './utils';

interface SpeedSample {
  timestamp: number;
  bytes: number;
}

export interface DownloadTaskEvents {
  progress: (progress: DownloadProgress) => void;
  status: (status: DownloadStatus, record: DownloadRecord) => void;
  completed: (record: DownloadRecord) => void;
  error: (err: Error, record: DownloadRecord) => void;
}

export class DownloadTask extends EventEmitter {
  private record: DownloadRecord;
  private readonly config: EngineConfig;
  private readonly store: MetadataStore;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly rateLimiter?: TokenBucketLimiter;

  private abortController: AbortController | null = null;
  private activePromise: Promise<DownloadRecord> | null = null;
  private pauseRequested = false;
  private cancelRequested = false;
  private speedSamples: SpeedSample[] = [];
  private progressTimer: NodeJS.Timeout | null = null;
  private activeConnections = 0;
  private hlsPercent: number | null = null;
  private hlsDownloadedBytes = 0;

  constructor(
    record: DownloadRecord,
    config: EngineConfig,
    store: MetadataStore,
    overrides?: {
      maxRetries?: number;
      retryDelayMs?: number;
      requestTimeoutMs?: number;
      rateLimiter?: TokenBucketLimiter;
    }
  ) {
    super();
    this.record = record;
    this.config = config;
    this.store = store;
    this.maxRetries = overrides?.maxRetries ?? config.maxRetries;
    this.retryDelayMs = overrides?.retryDelayMs ?? config.retryDelayMs;
    this.requestTimeoutMs = overrides?.requestTimeoutMs ?? config.requestTimeoutMs;
    this.rateLimiter = overrides?.rateLimiter;
  }

  override on<K extends keyof DownloadTaskEvents>(event: K, listener: DownloadTaskEvents[K]): this {
    return super.on(event, listener);
  }

  override emit<K extends keyof DownloadTaskEvents>(
    event: K,
    ...args: Parameters<DownloadTaskEvents[K]>
  ): boolean {
    return super.emit(event, ...args);
  }

  getId(): string {
    return this.record.id;
  }

  getRecord(): DownloadRecord {
    return {
      ...this.record,
      segments: this.record.segments.map((s) => ({ ...s })),
    };
  }

  getProgress(): DownloadProgress {
    const totalSize = this.record.totalSize;
    const downloadedBytes = this.record.isHls
      ? this.hlsDownloadedBytes || this.record.downloadedBytes
      : this.computeDownloadedBytes();
    const percent =
      this.record.isHls && this.hlsPercent !== null
        ? this.hlsPercent
        : totalSize && totalSize > 0
          ? Math.min(100, Number(((downloadedBytes / totalSize) * 100).toFixed(2)))
          : this.record.status === 'completed'
            ? 100
            : 0;
    const speedBytesPerSec = this.computeSpeed();
    const etaSeconds =
      totalSize && totalSize > 0 && speedBytesPerSec > 0
        ? Math.max(0, Math.ceil((totalSize - downloadedBytes) / speedBytesPerSec))
        : null;

    return {
      id: this.record.id,
      fileName: this.record.fileName,
      status: this.record.status,
      totalSize,
      downloadedBytes,
      percent,
      speedBytesPerSec,
      etaSeconds,
      activeConnections: this.activeConnections,
      segments: this.record.segments.map((s) => ({
        index: s.index,
        start: s.start,
        end: s.end,
        downloaded: s.downloaded,
        status: s.status,
      })),
    };
  }

  async start(): Promise<DownloadRecord> {
    if (this.activePromise) {
      return this.activePromise;
    }

    if (this.record.status === 'completed') {
      return this.getRecord();
    }

    this.pauseRequested = false;
    this.cancelRequested = false;
    this.abortController = new AbortController();
    this.speedSamples = [];

    this.activePromise = this.run().finally(() => {
      this.stopProgressTimer();
      this.activeConnections = 0;
      this.activePromise = null;
      this.abortController = null;
    });

    return this.activePromise;
  }

  async pause(): Promise<void> {
    if (!this.activePromise) {
      if (this.record.status === 'queued' || this.record.status === 'probing') {
        await this.setStatus('paused');
      }
      return;
    }

    this.pauseRequested = true;
    this.abortController?.abort();
    await this.activePromise.catch(() => undefined);
  }

  async cancel(removePartialFiles = true): Promise<void> {
    this.cancelRequested = true;
    this.pauseRequested = false;
    this.abortController?.abort();

    if (this.activePromise) {
      await this.activePromise.catch(() => undefined);
    }

    if (removePartialFiles) {
      await this.cleanupTempFiles();
    }

    await this.setStatus('canceled');
  }

  async updateUrl(newUrl: string): Promise<DownloadRecord> {
    if (this.activePromise) {
      throw new Error('Pause o download antes de atualizar a URL.');
    }
    if (this.record.status === 'completed') {
      throw new Error('Download ja foi concluido.');
    }

    const info = await probeRemoteFile({
      url: newUrl,
      userAgent: this.record.userAgent ?? this.config.userAgent,
      auth: this.record.auth,
      headers: this.record.headers,
      proxy: this.config.proxy,
      timeoutMs: this.requestTimeoutMs,
    });

    if (
      this.record.totalSize !== null &&
      info.totalSize !== null &&
      info.totalSize !== this.record.totalSize
    ) {
      throw new Error(
        `Tamanho divergente no novo link (${info.totalSize} bytes vs ${this.record.totalSize} bytes).`
      );
    }

    if (this.record.segments.length > 1 && !info.acceptRanges) {
      throw new Error('O novo servidor nao suporta retomada por partes (Range).');
    }

    this.record.url = newUrl;
    this.record.finalUrl = info.finalUrl;
    this.record.etag = info.etag;
    this.record.lastModified = info.lastModified;
    this.record.error = undefined;

    const nextStatus: DownloadStatus =
      this.record.status === 'error' || this.record.status === 'canceled'
        ? 'paused'
        : this.record.status;
    await this.setStatus(nextStatus);
    return this.getRecord();
  }

  private async run(): Promise<DownloadRecord> {
    const signal = this.abortController!.signal;

    try {
      if (this.record.segments.length === 0) {
        await this.initializeFromProbe(signal);
      } else {
        await this.syncSegmentsFromDisk();
      }

      if (this.pauseRequested) {
        await this.setStatus('paused');
        return this.getRecord();
      }

      if (this.cancelRequested) {
        await this.setStatus('canceled');
        return this.getRecord();
      }

      await this.setStatus('downloading');
      this.startProgressTimer();

      if (this.record.isHls) {
        this.hlsPercent = 0;
        this.hlsDownloadedBytes = 0;
        this.activeConnections = Math.max(1, Math.min(this.record.connections || 4, 6));
        const hlsResult = await downloadHlsStream({
          taskId: this.record.id,
          url: this.record.finalUrl || this.record.url,
          tempDir: this.record.tempDir,
          destinationPath: this.record.destinationPath,
          connections: this.record.connections || this.config.defaultConnections,
          userAgent: this.record.userAgent ?? this.config.userAgent,
          auth: this.record.auth,
          headers: this.record.headers,
          proxy: this.config.proxy,
          rateLimiter: this.rateLimiter,
          signal,
          onProgress: (info) => {
            this.hlsDownloadedBytes = info.downloadedBytes;
            this.record.downloadedBytes = info.downloadedBytes;
            this.hlsPercent =
              info.totalSegments > 0
                ? Math.min(100, Number(((info.completedSegments / info.totalSegments) * 100).toFixed(2)))
                : 0;
          },
        });
        this.record.totalSize = hlsResult.totalBytes;
        this.record.downloadedBytes = hlsResult.totalBytes;
        this.hlsPercent = 100;
        this.record.completedAt = new Date().toISOString();
        this.record.error = undefined;
        await this.setStatus('completed');
        this.emitProgress();
        this.emit('completed', this.getRecord());
        return this.getRecord();
      }

      await Promise.all(
        this.record.segments.map((segment) => this.downloadSegmentWithRetry(segment, signal))
      );

      if (this.pauseRequested) {
        this.markInFlightSegmentsPaused();
        await this.setStatus('paused');
        return this.getRecord();
      }

      if (this.cancelRequested) {
        await this.setStatus('canceled');
        return this.getRecord();
      }

      await this.setStatus('merging');
      await this.mergeSegments();
      await this.cleanupTempFiles();

      this.record.downloadedBytes = this.record.totalSize ?? this.computeDownloadedBytes();
      this.record.completedAt = new Date().toISOString();
      this.record.error = undefined;
      await this.setStatus('completed');
      this.emitProgress();
      this.emit('completed', this.getRecord());
      return this.getRecord();
    } catch (err) {
      if (this.pauseRequested) {
        this.markInFlightSegmentsPaused();
        await this.setStatus('paused');
        return this.getRecord();
      }

      if (this.cancelRequested) {
        await this.setStatus('canceled');
        return this.getRecord();
      }

      const error = err instanceof Error ? err : new Error(String(err));
      this.record.error = error.message;
      await this.setStatus('error');
      this.emit('error', error, this.getRecord());
      throw error;
    }
  }

  private async initializeFromProbe(signal: AbortSignal): Promise<void> {
    await this.setStatus('probing');

    const info = await probeRemoteFile({
      url: this.record.url,
      userAgent: this.record.userAgent ?? this.config.userAgent,
      auth: this.record.auth,
      headers: this.record.headers,
      proxy: this.config.proxy,
      timeoutMs: this.requestTimeoutMs,
      signal,
    });

    let chosenFileName = this.record.fileName
      ? sanitizeFileName(this.record.fileName)
      : info.fileName;

    const isHls = isHlsUrlOrMime(info.finalUrl || this.record.url, info.mimeType);
    if (isHls && chosenFileName.toLowerCase().endsWith('.m3u8')) {
      chosenFileName = `${chosenFileName.slice(0, -5) || 'video'}.ts`;
    }

    const resolvedCategory =
      this.record.autoCategory === false
        ? this.record.category
        : isHls
          ? 'video'
          : resolveCategoryByFileName(chosenFileName, this.config.categories).id;

    const targetDir =
      this.record.autoDestinationDir === false && this.record.destinationDir
        ? this.record.destinationDir
        : resolveCategoryFolder(this.config.defaultDownloadDir, resolvedCategory, this.config.categories);

    await fs.mkdir(targetDir, { recursive: true });
    await fs.mkdir(this.record.tempDir, { recursive: true });

    const resolvedPath = await resolveDestinationPath(
      targetDir,
      chosenFileName,
      this.config.duplicatePolicy
    );

    if (resolvedPath.skipped) {
      throw new Error(`Destination file already exists and duplicatePolicy is skip: ${resolvedPath.destinationPath}`);
    }

    this.record.finalUrl = info.finalUrl;
    this.record.fileName = resolvedPath.fileName;
    this.record.category = resolvedCategory;
    this.record.destinationDir = targetDir;
    this.record.destinationPath = resolvedPath.destinationPath;
    this.record.totalSize = isHls ? null : info.totalSize;
    this.record.acceptRanges = isHls ? false : info.acceptRanges;
    this.record.isHls = isHls;
    this.record.etag = info.etag;
    this.record.lastModified = info.lastModified;

    const desiredConnections = Math.max(1, this.record.connections || this.config.defaultConnections);
    const segments = this.createSegments(info.totalSize, info.acceptRanges, desiredConnections);
    this.record.connections = segments.length;
    this.record.segments = segments;
    this.record.updatedAt = new Date().toISOString();

    await this.store.saveRecord(this.record);
  }

  private createSegments(
    totalSize: number | null,
    acceptRanges: boolean,
    desiredConnections: number
  ): DownloadSegment[] {
    if (!acceptRanges || totalSize === null || totalSize <= 0) {
      return [
        {
          index: 0,
          start: 0,
          end: totalSize !== null && totalSize > 0 ? totalSize - 1 : -1,
          downloaded: 0,
          status: 'pending',
          tempFilePath: this.getSegmentTempPath(0),
        },
      ];
    }

    const maxBySize = Math.max(1, Math.floor(totalSize / this.config.minSegmentSizeBytes));
    const count = Math.max(1, Math.min(desiredConnections, maxBySize));
    const chunkSize = Math.floor(totalSize / count);
    const segments: DownloadSegment[] = [];

    for (let i = 0; i < count; i += 1) {
      const start = i * chunkSize;
      const end = i === count - 1 ? totalSize - 1 : start + chunkSize - 1;
      segments.push({
        index: i,
        start,
        end,
        downloaded: 0,
        status: 'pending',
        tempFilePath: this.getSegmentTempPath(i),
      });
    }

    return segments;
  }

  private getSegmentTempPath(index: number): string {
    return path.join(this.record.tempDir, `${this.record.id}.part.${index}`);
  }

  private async syncSegmentsFromDisk(): Promise<void> {
    await fs.mkdir(this.record.tempDir, { recursive: true });
    for (const segment of this.record.segments) {
      if (segment.status === 'completed') {
        continue;
      }
      try {
        const stat = await fs.stat(segment.tempFilePath);
        const expected = segment.end >= segment.start ? segment.end - segment.start + 1 : Infinity;
        segment.downloaded = Math.min(stat.size, expected);
        if (expected !== Infinity && segment.downloaded >= expected) {
          segment.status = 'completed';
        } else {
          segment.status = 'pending';
        }
      } catch {
        segment.downloaded = 0;
        segment.status = 'pending';
      }
    }
    this.record.downloadedBytes = this.computeDownloadedBytes();
    await this.store.saveRecord(this.record);
  }

  private async downloadSegmentWithRetry(segment: DownloadSegment, signal: AbortSignal): Promise<void> {
    if (segment.status === 'completed') {
      return;
    }

    let attempt = 0;
    while (true) {
      if (signal.aborted) {
        return;
      }

      try {
        await this.downloadSegmentOnce(segment, signal);
        return;
      } catch (err) {
        if (signal.aborted || this.pauseRequested || this.cancelRequested) {
          return;
        }

        attempt += 1;
        const message = err instanceof Error ? err.message : String(err);
        if (attempt > this.maxRetries) {
          segment.status = 'error';
          segment.error = message;
          await this.store.saveRecord(this.record);
          throw new Error(`Segment ${segment.index} failed after ${this.maxRetries} retries: ${message}`);
        }

        await sleep(this.retryDelayMs * attempt, signal).catch(() => undefined);
      }
    }
  }

  private async downloadSegmentOnce(segment: DownloadSegment, signal: AbortSignal): Promise<void> {
    const isUnknownLength = segment.end < 0;
    const expectedLength = isUnknownLength ? null : segment.end - segment.start + 1;

    if (expectedLength !== null && segment.downloaded >= expectedLength) {
      segment.status = 'completed';
      return;
    }

    const requestStart = segment.start + segment.downloaded;
    const rangeHeader =
      !isUnknownLength && this.record.acceptRanges
        ? `bytes=${requestStart}-${segment.end}`
        : isUnknownLength && segment.downloaded > 0 && this.record.acceptRanges
          ? `bytes=${segment.downloaded}-`
          : undefined;

    const headers = buildRequestHeaders({
      userAgent: this.record.userAgent ?? this.config.userAgent,
      auth: this.record.auth,
      headers: this.record.headers,
      range: rangeHeader,
    });

    segment.status = 'downloading';
    segment.error = undefined;
    this.activeConnections += 1;

    try {
      const targetUrl = this.record.finalUrl || this.record.url;
      const dispatcher = createProxyDispatcher(this.config.proxy, targetUrl);
      const reqInit = {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal,
        ...(dispatcher ? { dispatcher } : {}),
      };
      const response = await fetch(targetUrl, reqInit as RequestInit);

      if (!response.ok && response.status !== 206) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
      }

      if (!response.body) {
        throw new Error('Empty response body');
      }

      // If server returned 200 OK instead of 206 Partial Content, handle safely
      let appendMode = segment.downloaded > 0 && response.status === 206;
      if (response.status === 200 && segment.downloaded > 0) {
        if (this.record.segments.length > 1) {
          throw new Error('Server ignored Range header on multi-segment download');
        }
        segment.downloaded = 0;
        appendMode = false;
      }

      const fileStream = createWriteStream(segment.tempFilePath, {
        flags: appendMode ? 'a' : 'w',
      });

      const nodeStream = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream);
      if (this.rateLimiter) {
        const throttle = this.rateLimiter.createTransform(signal);
        throttle.on('data', (chunk: Buffer) => {
          segment.downloaded += chunk.length;
          this.record.downloadedBytes = this.computeDownloadedBytes();
        });
        await pipeline(nodeStream, throttle, fileStream, { signal });
      } else {
        nodeStream.on('data', (chunk: Buffer) => {
          segment.downloaded += chunk.length;
          this.record.downloadedBytes = this.computeDownloadedBytes();
        });
        await pipeline(nodeStream, fileStream, { signal });
      }

      if (expectedLength !== null && segment.downloaded < expectedLength) {
        throw new Error(
          `Segment ${segment.index} ended prematurely (${segment.downloaded}/${expectedLength} bytes)`
        );
      }

      segment.status = 'completed';
      await this.store.saveRecord(this.record);
    } finally {
      this.activeConnections = Math.max(0, this.activeConnections - 1);
    }
  }

  private async mergeSegments(): Promise<void> {
    await fs.mkdir(path.dirname(this.record.destinationPath), { recursive: true });

    if (this.record.segments.length === 1) {
      const onlySegment = this.record.segments[0];
      try {
        await fs.rename(onlySegment.tempFilePath, this.record.destinationPath);
        return;
      } catch {
        // Cross-device rename fallback: stream copy below
      }
    }

    const tempMergedPath = `${this.record.destinationPath}.${this.record.id}.merging`;
    const output = createWriteStream(tempMergedPath, { flags: 'w' });

    try {
      for (const segment of this.record.segments) {
        const input = createReadStream(segment.tempFilePath);
        await pipeline(input, output, { end: false });
      }
      await new Promise<void>((resolve, reject) => {
        output.end(() => resolve());
        output.on('error', reject);
      });
      await fs.rename(tempMergedPath, this.record.destinationPath);
    } catch (err) {
      output.destroy();
      await fs.rm(tempMergedPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  private async cleanupTempFiles(): Promise<void> {
    for (const segment of this.record.segments) {
      await fs.rm(segment.tempFilePath, { force: true }).catch(() => undefined);
    }
  }

  private markInFlightSegmentsPaused(): void {
    for (const segment of this.record.segments) {
      if (segment.status === 'downloading' || segment.status === 'pending') {
        segment.status = 'paused';
      }
    }
  }

  private computeDownloadedBytes(): number {
    if (this.record.isHls) {
      return this.hlsDownloadedBytes || this.record.downloadedBytes;
    }
    return this.record.segments.reduce((acc, s) => acc + s.downloaded, 0);
  }

  private computeSpeed(): number {
    const now = Date.now();
    const currentBytes = this.computeDownloadedBytes();
    this.speedSamples.push({ timestamp: now, bytes: currentBytes });

    // Keep samples within a 2-second rolling window
    const windowStart = now - 2000;
    while (this.speedSamples.length > 2 && this.speedSamples[0].timestamp < windowStart) {
      this.speedSamples.shift();
    }

    if (this.speedSamples.length < 2) {
      return 0;
    }

    const oldest = this.speedSamples[0];
    const newest = this.speedSamples[this.speedSamples.length - 1];
    const elapsedMs = newest.timestamp - oldest.timestamp;
    if (elapsedMs <= 0) {
      return 0;
    }

    const deltaBytes = Math.max(0, newest.bytes - oldest.bytes);
    return Math.round((deltaBytes * 1000) / elapsedMs);
  }

  private startProgressTimer(): void {
    this.stopProgressTimer();
    this.progressTimer = setInterval(() => {
      this.emitProgress();
    }, 250);
    this.progressTimer.unref?.();
  }

  private stopProgressTimer(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private emitProgress(): void {
    this.emit('progress', this.getProgress());
  }

  private async setStatus(status: DownloadStatus): Promise<void> {
    this.record.status = status;
    this.record.downloadedBytes = this.computeDownloadedBytes();
    this.record.updatedAt = new Date().toISOString();
    await this.store.saveRecord(this.record);
    this.emit('status', status, this.getRecord());
  }
}

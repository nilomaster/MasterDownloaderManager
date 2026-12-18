import { createDecipheriv } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createProxyDispatcher } from './proxyDispatcher';
import { TokenBucketLimiter } from './rateLimiter';
import { DownloadAuth, ProxyConfig } from './types';
import { buildRequestHeaders } from './utils';

export interface HlsKeyInfo {
  method: 'NONE' | 'AES-128';
  uri?: string;
  iv?: Buffer;
}

export interface HlsSegmentItem {
  index: number;
  url: string;
  sequence: number;
  key: HlsKeyInfo;
}

export interface HlsMediaPlaylist {
  initSegmentUrl?: string;
  segments: HlsSegmentItem[];
  isFmp4: boolean;
}

export function isHlsUrlOrMime(targetUrl: string, mimeType?: string): boolean {
  if (mimeType && mimeType.toLowerCase().includes('mpegurl')) {
    return true;
  }
  try {
    const parsed = new URL(targetUrl);
    return parsed.pathname.toLowerCase().endsWith('.m3u8');
  } catch {
    return targetUrl.toLowerCase().includes('.m3u8');
  }
}

export function parseMasterPlaylist(content: string, baseUrl: string): string | null {
  const lines = content.split(/\r?\n/).map((l) => l.trim());
  let bestBandwidth = -1;
  let bestUrl: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.startsWith('#EXT-X-STREAM-INF:')) {
      continue;
    }

    const bwMatch = /BANDWIDTH=(\d+)/i.exec(line);
    const bandwidth = bwMatch ? Number.parseInt(bwMatch[1], 10) : 0;

    // Next non-empty non-comment line is the variant playlist URI
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j];
      if (!next || next.startsWith('#')) {
        continue;
      }
      if (bandwidth >= bestBandwidth) {
        bestBandwidth = bandwidth;
        bestUrl = new URL(next, baseUrl).toString();
      }
      i = j;
      break;
    }
  }

  return bestUrl;
}

function parseAttributes(attrText: string): Record<string, string> {
  const result: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attrText)) !== null) {
    const key = match[1].toUpperCase();
    const val = match[3] !== undefined ? match[3] : match[2];
    result[key] = val.trim();
  }
  return result;
}

function parseHexIv(hexStr: string): Buffer | undefined {
  const cleaned = hexStr.replace(/^0x/i, '').padStart(32, '0').slice(-32);
  if (!/^[0-9a-f]{32}$/i.test(cleaned)) {
    return undefined;
  }
  return Buffer.from(cleaned, 'hex');
}

function sequenceToIv(sequence: number): Buffer {
  const buf = Buffer.alloc(16, 0);
  buf.writeUInt32BE(sequence >>> 0, 12);
  return buf;
}

export function parseMediaPlaylist(content: string, baseUrl: string): HlsMediaPlaylist {
  const lines = content.split(/\r?\n/).map((l) => l.trim());
  let mediaSequence = 0;
  let currentKey: HlsKeyInfo = { method: 'NONE' };
  let initSegmentUrl: string | undefined;
  const segments: HlsSegmentItem[] = [];
  let isFmp4 = false;

  for (const line of lines) {
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      const parsed = Number.parseInt(line.split(':')[1] ?? '0', 10);
      if (Number.isFinite(parsed)) {
        mediaSequence = parsed;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        initSegmentUrl = new URL(attrs.URI, baseUrl).toString();
        isFmp4 = true;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
      const method = (attrs.METHOD ?? 'NONE').toUpperCase();
      if (method === 'AES-128' && attrs.URI) {
        currentKey = {
          method: 'AES-128',
          uri: new URL(attrs.URI, baseUrl).toString(),
          iv: attrs.IV ? parseHexIv(attrs.IV) : undefined,
        };
      } else {
        currentKey = { method: 'NONE' };
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    const segUrl = new URL(line, baseUrl).toString();
    if (segUrl.toLowerCase().includes('.m4s') || segUrl.toLowerCase().includes('.mp4')) {
      isFmp4 = true;
    }

    const index = segments.length;
    segments.push({
      index,
      url: segUrl,
      sequence: mediaSequence + index,
      key: { ...currentKey },
    });
  }

  return { initSegmentUrl, segments, isFmp4 };
}

export interface HlsDownloadOptions {
  taskId: string;
  url: string;
  tempDir: string;
  destinationPath: string;
  connections: number;
  userAgent: string;
  auth?: DownloadAuth;
  headers?: Record<string, string>;
  proxy?: ProxyConfig;
  rateLimiter?: TokenBucketLimiter;
  signal: AbortSignal;
  onProgress: (info: {
    downloadedBytes: number;
    completedSegments: number;
    totalSegments: number;
  }) => void;
}

async function fetchBuffer(
  targetUrl: string,
  options: Pick<HlsDownloadOptions, 'userAgent' | 'auth' | 'headers' | 'proxy' | 'signal'>
): Promise<{ buffer: Buffer; finalUrl: string }> {
  const dispatcher = createProxyDispatcher(options.proxy, targetUrl);
  const headers = buildRequestHeaders({
    userAgent: options.userAgent,
    auth: options.auth,
    headers: options.headers,
  });

  const resp = await fetch(targetUrl, {
    method: 'GET',
    headers,
    redirect: 'follow',
    signal: options.signal,
    ...(dispatcher ? { dispatcher } : {}),
  } as RequestInit);

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ${resp.statusText}`.trim());
  }

  const arr = await resp.arrayBuffer();
  return { buffer: Buffer.from(arr), finalUrl: resp.url || targetUrl };
}

export async function downloadHlsStream(options: HlsDownloadOptions): Promise<{
  totalBytes: number;
  finalUrl: string;
  isFmp4: boolean;
}> {
  const initial = await fetchBuffer(options.url, options);
  let playlistText = initial.buffer.toString('utf8');
  let playlistUrl = initial.finalUrl;

  const variantUrl = parseMasterPlaylist(playlistText, playlistUrl);
  if (variantUrl) {
    const variant = await fetchBuffer(variantUrl, options);
    playlistText = variant.buffer.toString('utf8');
    playlistUrl = variant.finalUrl;
  }

  const media = parseMediaPlaylist(playlistText, playlistUrl);
  if (media.segments.length === 0) {
    throw new Error('Playlist HLS (.m3u8) nao contem segmentos de midia.');
  }

  await fs.mkdir(options.tempDir, { recursive: true });
  await fs.mkdir(path.dirname(options.destinationPath), { recursive: true });

  const keyCache = new Map<string, Buffer>();
  const getKey = async (uri: string): Promise<Buffer> => {
    const cached = keyCache.get(uri);
    if (cached) return cached;
    const { buffer } = await fetchBuffer(uri, options);
    keyCache.set(uri, buffer);
    return buffer;
  };

  let downloadedBytes = 0;
  let completedSegments = 0;
  const totalSegments = media.segments.length + (media.initSegmentUrl ? 1 : 0);
  const partPaths: string[] = [];

  if (media.initSegmentUrl) {
    const initPart = path.join(options.tempDir, `${options.taskId}.hls.init.part`);
    partPaths.push(initPart);
    const { buffer } = await fetchBuffer(media.initSegmentUrl, options);
    if (options.rateLimiter) {
      await options.rateLimiter.consume(buffer.length, options.signal);
    }
    await fs.writeFile(initPart, buffer);
    downloadedBytes += buffer.length;
    completedSegments += 1;
    options.onProgress({ downloadedBytes, completedSegments, totalSegments });
  }

  const segPartPaths = media.segments.map((seg) =>
    path.join(options.tempDir, `${options.taskId}.hls.${seg.index}.part`)
  );
  partPaths.push(...segPartPaths);

  const concurrency = Math.max(1, Math.min(options.connections, 6));
  let cursor = 0;

  const worker = async () => {
    while (true) {
      if (options.signal.aborted) {
        throw new Error('Aborted');
      }
      const idx = cursor;
      cursor += 1;
      if (idx >= media.segments.length) {
        return;
      }

      const seg = media.segments[idx];
      const outPart = segPartPaths[idx];
      const { buffer: rawSeg } = await fetchBuffer(seg.url, options);

      if (options.rateLimiter) {
        await options.rateLimiter.consume(rawSeg.length, options.signal);
      }

      let finalBuf = rawSeg;
      if (seg.key.method === 'AES-128' && seg.key.uri) {
        const keyBuf = await getKey(seg.key.uri);
        const iv = seg.key.iv ?? sequenceToIv(seg.sequence);
        const decipher = createDecipheriv('aes-128-cbc', keyBuf, iv);
        finalBuf = Buffer.concat([decipher.update(rawSeg), decipher.final()]);
      }

      await fs.writeFile(outPart, finalBuf);
      downloadedBytes += finalBuf.length;
      completedSegments += 1;
      options.onProgress({ downloadedBytes, completedSegments, totalSegments });
    }
  };

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const tempOut = `${options.destinationPath}.${options.taskId}.merging`;
    const output = createWriteStream(tempOut, { flags: 'w' });
    try {
      for (const p of partPaths) {
        await pipeline(createReadStream(p), output, { end: false });
      }
      await new Promise<void>((resolve, reject) => {
        output.end(() => resolve());
        output.on('error', reject);
      });
      await fs.rename(tempOut, options.destinationPath);
    } catch (err) {
      output.destroy();
      await fs.rm(tempOut, { force: true }).catch(() => undefined);
      throw err;
    }

    return {
      totalBytes: downloadedBytes,
      finalUrl: playlistUrl,
      isFmp4: media.isFmp4,
    };
  } finally {
    await Promise.all(partPaths.map((p) => fs.rm(p, { force: true }).catch(() => undefined)));
  }
}

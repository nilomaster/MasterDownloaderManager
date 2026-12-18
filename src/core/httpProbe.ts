import { createProxyDispatcher } from './proxyDispatcher';
import { DownloadAuth, ProxyConfig, RemoteFileInfo } from './types';
import { buildRequestHeaders, extractFileName } from './utils';

export interface ProbeOptions {
  url: string;
  userAgent: string;
  auth?: DownloadAuth;
  headers?: Record<string, string>;
  proxy?: ProxyConfig;
  timeoutMs: number;
  signal?: AbortSignal;
}

function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) {
    return null;
  }
  // Format: bytes 0-0/12345 or bytes */12345
  const match = /\/(\d+|\*)\s*$/i.exec(contentRange.trim());
  if (!match || !match[1] || match[1] === '*') {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveInt(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

export async function probeRemoteFile(options: ProbeOptions): Promise<RemoteFileInfo> {
  const baseHeaders = buildRequestHeaders({
    userAgent: options.userAgent,
    auth: options.auth,
    headers: options.headers,
  });
  const dispatcher = createProxyDispatcher(options.proxy, options.url);

  // First try HEAD request to avoid downloading payload
  try {
    const headInit = {
      method: 'HEAD',
      headers: baseHeaders,
      redirect: 'follow',
      signal: combineSignals(options.timeoutMs, options.signal),
      ...(dispatcher ? { dispatcher } : {}),
    };
    const headResp = await fetch(options.url, headInit as RequestInit);

    if (headResp.ok) {
      const finalUrl = headResp.url || options.url;
      const contentLength = parsePositiveInt(headResp.headers.get('content-length'));
      const acceptRangesHeader = (headResp.headers.get('accept-ranges') ?? '').toLowerCase();
      const acceptRanges = acceptRangesHeader === 'bytes' && contentLength !== null && contentLength > 0;
      const contentDisposition = headResp.headers.get('content-disposition') ?? undefined;

      return {
        finalUrl,
        fileName: extractFileName(contentDisposition, finalUrl),
        totalSize: contentLength,
        acceptRanges,
        mimeType: headResp.headers.get('content-type') ?? undefined,
        etag: headResp.headers.get('etag') ?? undefined,
        lastModified: headResp.headers.get('last-modified') ?? undefined,
      };
    }

    // If server rejects HEAD (405 Method Not Allowed / 501 / 403), fall through to ranged GET
    if (headResp.status !== 405 && headResp.status !== 501 && headResp.status !== 403) {
      throw new Error(`HTTP ${headResp.status} ${headResp.statusText}`.trim());
    }
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    // Fall through to ranged GET probe when HEAD fails on quirky servers
  }

  const rangeHeaders = buildRequestHeaders({
    userAgent: options.userAgent,
    auth: options.auth,
    headers: options.headers,
    range: 'bytes=0-0',
  });

  const getInit = {
    method: 'GET',
    headers: rangeHeaders,
    redirect: 'follow',
    signal: combineSignals(options.timeoutMs, options.signal),
    ...(dispatcher ? { dispatcher } : {}),
  };
  const getResp = await fetch(options.url, getInit as RequestInit);

  // Cancel body immediately so we do not pull the whole file during probing
  if (getResp.body) {
    await getResp.body.cancel().catch(() => undefined);
  }

  if (!getResp.ok && getResp.status !== 206) {
    throw new Error(`HTTP ${getResp.status} ${getResp.statusText}`.trim());
  }

  const finalUrl = getResp.url || options.url;
  const contentDisposition = getResp.headers.get('content-disposition') ?? undefined;
  const isPartial = getResp.status === 206;
  const totalFromRange = parseContentRangeTotal(getResp.headers.get('content-range'));
  const contentLength = parsePositiveInt(getResp.headers.get('content-length'));
  const totalSize = isPartial ? (totalFromRange ?? contentLength) : contentLength;
  const acceptRangesHeader = (getResp.headers.get('accept-ranges') ?? '').toLowerCase();
  const acceptRanges = (isPartial || acceptRangesHeader === 'bytes') && totalSize !== null && totalSize > 0;

  return {
    finalUrl,
    fileName: extractFileName(contentDisposition, finalUrl),
    totalSize,
    acceptRanges,
    mimeType: getResp.headers.get('content-type') ?? undefined,
    etag: getResp.headers.get('etag') ?? undefined,
    lastModified: getResp.headers.get('last-modified') ?? undefined,
  };
}

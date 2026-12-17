import fs from 'node:fs/promises';
import path from 'node:path';
import { DownloadAuth, DuplicatePolicy } from './types';

const INVALID_WINDOWS_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;

export function sanitizeFileName(rawName: string): string {
  const trimmed = rawName.trim();
  const cleaned = trimmed.replace(INVALID_WINDOWS_CHARS, '_').replace(/\.+$/, '');
  return cleaned.length > 0 ? cleaned : 'download.bin';
}

export function extractFileName(contentDisposition: string | undefined, targetUrl: string): string {
  if (contentDisposition) {
    // RFC 5987 filename*=UTF-8''encoded-name
    const utf8Match = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/i.exec(contentDisposition);
    if (utf8Match && utf8Match[1]) {
      try {
        return sanitizeFileName(decodeURIComponent(utf8Match[1].trim()));
      } catch {
        return sanitizeFileName(utf8Match[1].trim());
      }
    }

    const plainMatch = /filename\s*=\s*(?:"([^"]+)"|([^;\r\n]+))/i.exec(contentDisposition);
    const extracted = plainMatch?.[1] ?? plainMatch?.[2];
    if (extracted) {
      return sanitizeFileName(extracted);
    }
  }

  try {
    const parsed = new URL(targetUrl);
    const base = path.posix.basename(parsed.pathname);
    if (base && base !== '/') {
      return sanitizeFileName(decodeURIComponent(base));
    }
  } catch {
    // Ignore malformed URL fallback
  }

  return 'download.bin';
}

export async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function resolveDestinationPath(
  dir: string,
  fileName: string,
  policy: DuplicatePolicy
): Promise<{ destinationPath: string; fileName: string; skipped: boolean }> {
  const initialPath = path.join(dir, fileName);
  if (!(await fileExists(initialPath))) {
    return { destinationPath: initialPath, fileName, skipped: false };
  }

  if (policy === 'overwrite') {
    return { destinationPath: initialPath, fileName, skipped: false };
  }

  if (policy === 'skip') {
    return { destinationPath: initialPath, fileName, skipped: true };
  }

  const ext = path.extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;

  for (let counter = 1; counter <= 9999; counter += 1) {
    const candidateName = `${stem} (${counter})${ext}`;
    const candidatePath = path.join(dir, candidateName);
    if (!(await fileExists(candidatePath))) {
      return { destinationPath: candidatePath, fileName: candidateName, skipped: false };
    }
  }

  const fallbackName = `${stem} (${Date.now()})${ext}`;
  return {
    destinationPath: path.join(dir, fallbackName),
    fileName: fallbackName,
    skipped: false,
  };
}

export function buildRequestHeaders(options: {
  userAgent: string;
  auth?: DownloadAuth;
  headers?: Record<string, string>;
  range?: string;
}): Record<string, string> {
  const result: Record<string, string> = {
    'User-Agent': options.userAgent,
    ...(options.headers ?? {}),
  };

  if (options.auth) {
    const token = Buffer.from(`${options.auth.username}:${options.auth.password}`, 'utf8').toString('base64');
    result['Authorization'] = `Basic ${token}`;
  }

  if (options.range) {
    result['Range'] = options.range;
  }

  return result;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

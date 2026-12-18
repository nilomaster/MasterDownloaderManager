const BRIDGE_BASE = 'http://127.0.0.1:45821';
const extApi = typeof browser !== 'undefined' ? browser : chrome;

const DEFAULT_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.mp3', '.aac', '.wav', '.flac', '.ogg', '.m4a',
  '.exe', '.msi', '.msu', '.apk', '.dmg', '.iso', '.bin',
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm'
]);

const TRACKED_MIMES = new Set([
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-msi',
  'application/octet-stream',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/pdf',
  'application/vnd.android.package-archive'
]);

const cachedState = {
  online: false,
  enabled: true,
  autoStart: false,
  browserEnabled: true,
  extensions: DEFAULT_EXTENSIONS,
  lastRefreshedAt: 0
};

function detectBrowserId() {
  const ua = (navigator.userAgent || '').toLowerCase();
  if (ua.includes('firefox/')) return 'firefox';
  if (ua.includes('edg/')) return 'edge';
  if (ua.includes('opr/') || ua.includes('opera')) {
    return ua.includes('gx') ? 'opera-gx' : 'opera';
  }
  if (typeof navigator.brave !== 'undefined' || ua.includes('brave')) {
    return 'brave';
  }
  return 'chrome';
}

async function refreshCache() {
  const browserId = detectBrowserId();
  try {
    const stored = await extApi.storage.local.get({
      enabled: true,
      autoStart: false
    });
    cachedState.enabled = Boolean(stored.enabled);
    cachedState.autoStart = Boolean(stored.autoStart);
  } catch {
    // Keep previous settings
  }

  try {
    const resp = await fetch(`${BRIDGE_BASE}/config?browser=${encodeURIComponent(browserId)}`, {
      signal: AbortSignal.timeout(500)
    });
    if (!resp.ok) {
      cachedState.online = false;
      return;
    }
    const json = await resp.json();
    cachedState.online = true;
    cachedState.lastRefreshedAt = Date.now();
    if (Array.isArray(json.extensions) && json.extensions.length > 0) {
      cachedState.extensions = new Set(json.extensions.map((e) => String(e).toLowerCase()));
    }
    cachedState.browserEnabled =
      json.enabledBrowsers && typeof json.enabledBrowsers === 'object'
        ? json.enabledBrowsers[browserId] !== false
        : json.browserEnabled !== false;
  } catch {
    cachedState.online = false;
  }
}

// Keep cache warm so downloads can be canceled synchronously before Save As dialog opens
void refreshCache();
setInterval(() => {
  void refreshCache();
}, 3000);

extApi.storage.onChanged.addListener((changes) => {
  if (changes.enabled) {
    cachedState.enabled = Boolean(changes.enabled.newValue);
  }
  if (changes.autoStart) {
    cachedState.autoStart = Boolean(changes.autoStart.newValue);
  }
});

function getFileExtension(urlStr, filename) {
  const candidate = filename || urlStr;
  try {
    const pathname = filename ? candidate : new URL(candidate).pathname;
    const dotIdx = pathname.lastIndexOf('.');
    if (dotIdx === -1) return '';
    return pathname.slice(dotIdx).toLowerCase().split(/[?#]/)[0];
  } catch {
    return '';
  }
}

function shouldInterceptDownload(url, filename, mime, extensionsSet) {
  const ext = getFileExtension(url, filename);
  if (ext && extensionsSet.has(ext)) {
    return true;
  }
  if (mime) {
    const normalized = mime.toLowerCase().split(';')[0].trim();
    if (TRACKED_MIMES.has(normalized) || normalized.startsWith('video/') || normalized.startsWith('audio/')) {
      return true;
    }
  }
  return false;
}

async function sendToDesktopApp(payload) {
  const resp = await fetch(`${BRIDGE_BASE}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      browserId: detectBrowserId()
    }),
    signal: AbortSignal.timeout(1500)
  });
  return resp.ok;
}

function cancelAndEraseImmediate(downloadId) {
  try {
    extApi.downloads.cancel(downloadId, () => {
      void extApi.runtime.lastError;
      try {
        extApi.downloads.erase({ id: downloadId }, () => {
          void extApi.runtime.lastError;
        });
      } catch {
        // Ignore erase failure
      }
    });
  } catch {
    // Ignore cancel failure
  }
}

extApi.runtime.onInstalled.addListener(() => {
  extApi.contextMenus.create({
    id: 'mdm-download-link',
    title: 'Baixar com Master Download Manager',
    contexts: ['link', 'video', 'audio']
  });
  void refreshCache();
});

extApi.runtime.onStartup?.addListener(() => {
  void refreshCache();
});

extApi.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== 'mdm-download-link') {
    return;
  }
  const targetUrl = info.linkUrl || info.srcUrl;
  if (!targetUrl || (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))) {
    return;
  }
  await refreshCache();
  await sendToDesktopApp({
    url: targetUrl,
    referrer: info.pageUrl,
    autoStart: cachedState.autoStart
  }).catch(() => undefined);
});

extApi.downloads.onCreated.addListener((item) => {
  const url = item.finalUrl || item.url;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return;
  }

  // Fast synchronous path using warm cache so Chrome does not pop up Save As dialog
  if (cachedState.online && cachedState.enabled && cachedState.browserEnabled) {
    if (shouldInterceptDownload(url, item.filename, item.mime, cachedState.extensions)) {
      cancelAndEraseImmediate(item.id);
      void sendToDesktopApp({
        url,
        fileName: item.filename ? item.filename.split(/[\\/]/).pop() : undefined,
        referrer: item.referrer || undefined,
        autoStart: cachedState.autoStart
      });
      return;
    }
  }

  // Fallback async path if service worker just woke up with cold cache
  void (async () => {
    await refreshCache();
    if (!cachedState.online || !cachedState.enabled || !cachedState.browserEnabled) {
      return;
    }
    if (!shouldInterceptDownload(url, item.filename, item.mime, cachedState.extensions)) {
      return;
    }
    cancelAndEraseImmediate(item.id);
    await sendToDesktopApp({
      url,
      fileName: item.filename ? item.filename.split(/[\\/]/).pop() : undefined,
      referrer: item.referrer || undefined,
      autoStart: cachedState.autoStart
    });
  })();
});

extApi.downloads.onDeterminingFilename?.addListener((item) => {
  const url = item.finalUrl || item.url;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return;
  }
  if (!cachedState.online || !cachedState.enabled || !cachedState.browserEnabled) {
    return;
  }
  if (shouldInterceptDownload(url, item.filename, item.mime, cachedState.extensions)) {
    cancelAndEraseImmediate(item.id);
  }
});

// Detect HLS (.m3u8) and direct video streams per tab
async function recordDetectedMedia(tabId, mediaItem) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const data = await extApi.storage.local.get({ detectedMediaByTab: {} });
    const map = data.detectedMediaByTab || {};
    const list = Array.isArray(map[tabId]) ? map[tabId] : [];
    if (list.some((item) => item.url === mediaItem.url)) {
      return;
    }
    const updated = [mediaItem, ...list].slice(0, 12);
    map[tabId] = updated;
    await extApi.storage.local.set({ detectedMediaByTab: map });
    extApi.action?.setBadgeText?.({ text: String(updated.length), tabId });
    extApi.action?.setBadgeBackgroundColor?.({ color: '#16a34a', tabId });
  } catch {
    // Ignore storage error
  }
}

function isMediaStreamResponse(url, headers) {
  const lowerUrl = url.toLowerCase();
  const pathPart = lowerUrl.split('?')[0];
  // Skip individual HLS/DASH media chunks; capture the playlist (.m3u8) or full video instead
  if (pathPart.endsWith('.m4s') || pathPart.endsWith('.ts')) {
    return null;
  }
  if (lowerUrl.includes('.m3u8')) {
    return { kind: 'HLS (.m3u8)', isHls: true };
  }
  const ctHeader = (headers || []).find((h) => h.name && h.name.toLowerCase() === 'content-type');
  const ct = (ctHeader?.value || '').toLowerCase();
  if (ct.includes('mpegurl')) {
    return { kind: 'HLS (.m3u8)', isHls: true };
  }
  if (ct.startsWith('video/mp4') || ct.startsWith('video/webm')) {
    return { kind: ct.split(';')[0], isHls: false };
  }
  return null;
}

extApi.webRequest?.onResponseStarted?.addListener(
  (details) => {
    if (details.tabId < 0 || !details.url.startsWith('http')) return;
    if (details.url.startsWith('http://127.0.0.1:45821')) return;
    const match = isMediaStreamResponse(details.url, details.responseHeaders);
    if (!match) return;

    void recordDetectedMedia(details.tabId, {
      url: details.url,
      kind: match.kind,
      isHls: match.isHls,
      title: details.url.split('/').pop()?.split('?')[0] || 'video.ts',
      detectedAt: Date.now()
    });
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['responseHeaders']
);

extApi.tabs?.onRemoved?.addListener(async (tabId) => {
  try {
    const data = await extApi.storage.local.get({ detectedMediaByTab: {} });
    const map = data.detectedMediaByTab || {};
    if (map[tabId]) {
      delete map[tabId];
      await extApi.storage.local.set({ detectedMediaByTab: map });
    }
  } catch {
    // Ignore
  }
});

extApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  if (message.type === 'GET_TAB_MEDIA') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ media: [] });
      return false;
    }
    extApi.storage.local
      .get({ detectedMediaByTab: {} })
      .then((data) => {
        const map = data.detectedMediaByTab || {};
        sendResponse({ media: Array.isArray(map[tabId]) ? map[tabId] : [] });
      })
      .catch(() => sendResponse({ media: [] }));
    return true;
  }

  if (message.type === 'DOWNLOAD_MEDIA_URL') {
    sendToDesktopApp({
      url: message.url,
      referrer: message.referrer,
      autoStart: cachedState.autoStart
    })
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

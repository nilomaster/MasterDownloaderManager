const BRIDGE_BASE = 'http://127.0.0.1:45821';
const extApi = typeof browser !== 'undefined' ? browser : chrome;

const DEFAULT_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.mp3', '.aac', '.wav', '.flac', '.ogg', '.m4a',
  '.exe', '.msi', '.msu', '.apk', '.dmg', '.iso', '.bin',
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm'
]);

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

async function getSettings() {
  const data = await extApi.storage.local.get({
    enabled: true,
    autoStart: false
  });
  return data;
}

async function fetchBridgeConfig() {
  const browserId = detectBrowserId();
  try {
    const resp = await fetch(`${BRIDGE_BASE}/config?browser=${encodeURIComponent(browserId)}`, {
      signal: AbortSignal.timeout(600)
    });
    if (!resp.ok) {
      return { extensions: DEFAULT_EXTENSIONS, browserEnabled: true };
    }
    const json = await resp.json();
    const extensions =
      Array.isArray(json.extensions) && json.extensions.length > 0
        ? new Set(json.extensions.map((e) => String(e).toLowerCase()))
        : DEFAULT_EXTENSIONS;
    const browserEnabled =
      json.enabledBrowsers && typeof json.enabledBrowsers === 'object'
        ? json.enabledBrowsers[browserId] !== false
        : json.browserEnabled !== false;
    return {
      extensions,
      browserEnabled
    };
  } catch {
    return { extensions: DEFAULT_EXTENSIONS, browserEnabled: true };
  }
}

async function isBridgeOnline() {
  try {
    const resp = await fetch(`${BRIDGE_BASE}/ping`, {
      signal: AbortSignal.timeout(500)
    });
    return resp.ok;
  } catch {
    return false;
  }
}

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

extApi.runtime.onInstalled.addListener(() => {
  extApi.contextMenus.create({
    id: 'mdm-download-link',
    title: 'Baixar com Master Download Manager',
    contexts: ['link', 'video', 'audio']
  });
});

extApi.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== 'mdm-download-link') {
    return;
  }
  const targetUrl = info.linkUrl || info.srcUrl;
  if (!targetUrl || (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))) {
    return;
  }
  const settings = await getSettings();
  await sendToDesktopApp({
    url: targetUrl,
    referrer: info.pageUrl,
    autoStart: settings.autoStart
  }).catch(() => undefined);
});

extApi.downloads.onCreated.addListener(async (item) => {
  const url = item.finalUrl || item.url;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return;
  }

  const settings = await getSettings();
  if (!settings.enabled) {
    return;
  }

  const { extensions, browserEnabled } = await fetchBridgeConfig();
  if (!browserEnabled) {
    return;
  }

  const ext = getFileExtension(url, item.filename);
  if (!ext || !extensions.has(ext)) {
    return;
  }

  const online = await isBridgeOnline();
  if (!online) {
    return;
  }

  try {
    await extApi.downloads.cancel(item.id);
    await extApi.downloads.erase({ id: item.id });
    await sendToDesktopApp({
      url,
      fileName: item.filename ? item.filename.split(/[\\/]/).pop() : undefined,
      referrer: item.referrer || undefined,
      autoStart: settings.autoStart
    });
  } catch {
    // Ignore errors if download already finished before cancellation
  }
});

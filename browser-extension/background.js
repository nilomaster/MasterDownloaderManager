const BRIDGE_BASE = 'http://127.0.0.1:45821';

const DEFAULT_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.mp3', '.aac', '.wav', '.flac', '.ogg', '.m4a',
  '.exe', '.msi', '.msu', '.apk', '.dmg', '.iso', '.bin',
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm'
]);

async function getSettings() {
  const data = await chrome.storage.local.get({
    enabled: true,
    autoStart: false
  });
  return data;
}

async function fetchBridgeConfig() {
  try {
    const resp = await fetch(`${BRIDGE_BASE}/config`, {
      signal: AbortSignal.timeout(600)
    });
    if (!resp.ok) return DEFAULT_EXTENSIONS;
    const json = await resp.json();
    if (Array.isArray(json.extensions) && json.extensions.length > 0) {
      return new Set(json.extensions.map((e) => String(e).toLowerCase()));
    }
  } catch {
    // App desktop not reachable, fall back to default extensions
  }
  return DEFAULT_EXTENSIONS;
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
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(1500)
  });
  return resp.ok;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'mdm-download-link',
    title: 'Baixar com Master Download Manager',
    contexts: ['link', 'video', 'audio']
  });
});

chrome.contextMenus.onClicked.addListener(async (info) => {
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

chrome.downloads.onCreated.addListener(async (item) => {
  const url = item.finalUrl || item.url;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return;
  }

  const settings = await getSettings();
  if (!settings.enabled) {
    return;
  }

  const tracked = await fetchBridgeConfig();
  const ext = getFileExtension(url, item.filename);
  if (!ext || !tracked.has(ext)) {
    return;
  }

  const online = await isBridgeOnline();
  if (!online) {
    return;
  }

  try {
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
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

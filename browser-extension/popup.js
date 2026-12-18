const BRIDGE_BASE = 'http://127.0.0.1:45821';
const extApi = typeof browser !== 'undefined' ? browser : chrome;

async function checkStatus() {
  const badge = document.getElementById('status-badge');
  try {
    const resp = await fetch(`${BRIDGE_BASE}/ping`, { signal: AbortSignal.timeout(700) });
    if (resp.ok) {
      badge.textContent = 'Conectado';
      badge.className = 'badge online';
      return;
    }
  } catch {
    // Offline
  }
  badge.textContent = 'Desconectado';
  badge.className = 'badge offline';
}

async function renderTabMedia(autoStart) {
  const container = document.getElementById('media-list');
  const tabs = await extApi.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || typeof activeTab.id !== 'number') {
    return;
  }

  const data = await extApi.storage.local.get({ detectedMediaByTab: {} });
  const list = (data.detectedMediaByTab && data.detectedMediaByTab[activeTab.id]) || [];
  if (list.length === 0) {
    return;
  }

  container.innerHTML = '';
  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'media-item';

    const label = document.createElement('div');
    label.className = 'media-name';
    label.title = item.url;
    label.textContent = `[${item.kind}] ${item.title}`;

    const btn = document.createElement('button');
    btn.className = 'media-btn';
    btn.textContent = 'Baixar';
    btn.addEventListener('click', async () => {
      await fetch(`${BRIDGE_BASE}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: item.url,
          referrer: activeTab.url,
          autoStart
        })
      }).catch(() => undefined);
      window.close();
    });

    row.appendChild(label);
    row.appendChild(btn);
    container.appendChild(row);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const enabledBox = document.getElementById('opt-enabled');
  const autoStartBox = document.getElementById('opt-autostart');
  const videoPanelBox = document.getElementById('opt-videopanel');

  const stored = await extApi.storage.local.get({
    enabled: true,
    autoStart: false,
    showVideoPanel: true
  });
  enabledBox.checked = Boolean(stored.enabled);
  autoStartBox.checked = Boolean(stored.autoStart);
  videoPanelBox.checked = Boolean(stored.showVideoPanel);

  enabledBox.addEventListener('change', () => {
    void extApi.storage.local.set({ enabled: enabledBox.checked });
  });

  autoStartBox.addEventListener('change', () => {
    void extApi.storage.local.set({ autoStart: autoStartBox.checked });
  });

  videoPanelBox.addEventListener('change', () => {
    void extApi.storage.local.set({ showVideoPanel: videoPanelBox.checked });
  });

  await checkStatus();
  await renderTabMedia(Boolean(stored.autoStart));
});

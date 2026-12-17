const BRIDGE_BASE = 'http://127.0.0.1:45821';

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

document.addEventListener('DOMContentLoaded', async () => {
  const enabledBox = document.getElementById('opt-enabled');
  const autoStartBox = document.getElementById('opt-autostart');

  const stored = await chrome.storage.local.get({ enabled: true, autoStart: false });
  enabledBox.checked = Boolean(stored.enabled);
  autoStartBox.checked = Boolean(stored.autoStart);

  enabledBox.addEventListener('change', () => {
    void chrome.storage.local.set({ enabled: enabledBox.checked });
  });

  autoStartBox.addEventListener('change', () => {
    void chrome.storage.local.set({ autoStart: autoStartBox.checked });
  });

  await checkStatus();
});

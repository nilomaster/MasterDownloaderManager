(() => {
  const hostname = window.location.hostname.toLowerCase();
  // Respect Chrome Web Store policy: do not inject download overlay on YouTube
  if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com') || hostname === 'youtu.be') {
    return;
  }

  const extApi = typeof browser !== 'undefined' ? browser : chrome;

  let panelEnabled = true;
  let activeVideo = null;
  let hideTimer = null;
  let menuOpen = false;
  let cachedTabMedia = [];

  // Host element with Shadow DOM so page CSS cannot break our button
  const host = document.createElement('div');
  host.id = 'mdm-floating-video-host';
  host.style.position = 'fixed';
  host.style.zIndex = '2147483647';
  host.style.display = 'none';
  host.style.pointerEvents = 'auto';

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      .mdm-wrap {
        font-family: 'Segoe UI', Tahoma, sans-serif;
        font-size: 12px;
        position: relative;
      }
      .mdm-btn-group {
        display: inline-flex;
        align-items: stretch;
        border-radius: 4px;
        overflow: hidden;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35);
        border: 1px solid rgba(255, 255, 255, 0.25);
      }
      .mdm-btn {
        background: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%);
        color: #ffffff;
        border: none;
        padding: 6px 10px;
        cursor: pointer;
        font-weight: 600;
        font-size: 12px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .mdm-btn:hover {
        background: linear-gradient(180deg, #3b82f6 0%, #2563eb 100%);
      }
      .mdm-toggle {
        background: #1e40af;
        color: #ffffff;
        border: none;
        border-left: 1px solid rgba(255, 255, 255, 0.22);
        padding: 0 7px;
        cursor: pointer;
        font-size: 11px;
        display: none;
      }
      .mdm-toggle.visible {
        display: inline-flex;
        align-items: center;
      }
      .mdm-menu {
        position: absolute;
        top: 100%;
        right: 0;
        margin-top: 4px;
        min-width: 240px;
        max-width: 320px;
        background: #ffffff;
        color: #1f2937;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
        display: none;
        flex-direction: column;
        padding: 4px 0;
      }
      .mdm-menu.open {
        display: flex;
      }
      .mdm-menu-item {
        padding: 6px 10px;
        cursor: pointer;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: 11px;
      }
      .mdm-menu-item:hover {
        background: #e5f1fb;
      }
    </style>
    <div class="mdm-wrap">
      <div class="mdm-btn-group">
        <button type="button" class="mdm-btn" id="mdm-dl-main">
          <span>&#8681;</span>
          <span id="mdm-dl-label">Baixar este video</span>
        </button>
        <button type="button" class="mdm-toggle" id="mdm-dl-more" title="Escolher stream">&#9662;</button>
      </div>
      <div class="mdm-menu" id="mdm-dl-menu"></div>
    </div>
  `;

  const mainBtn = shadow.getElementById('mdm-dl-main');
  const mainLabel = shadow.getElementById('mdm-dl-label');
  const moreBtn = shadow.getElementById('mdm-dl-more');
  const menuEl = shadow.getElementById('mdm-dl-menu');

  function ensureAttached() {
    if (!host.isConnected && document.documentElement) {
      document.documentElement.appendChild(host);
    }
  }

  function loadSettings() {
    extApi.storage?.local
      ?.get({ showVideoPanel: true })
      .then((res) => {
        panelEnabled = Boolean(res.showVideoPanel);
        if (!panelEnabled) hidePanel();
      })
      .catch(() => undefined);
  }

  extApi.storage?.onChanged?.addListener((changes) => {
    if (changes.showVideoPanel) {
      panelEnabled = Boolean(changes.showVideoPanel.newValue);
      if (!panelEnabled) hidePanel();
    }
  });

  function collectDirectVideoUrl(video) {
    if (!video) return null;
    const candidate = video.currentSrc || video.src;
    if (candidate && (candidate.startsWith('http://') || candidate.startsWith('https://'))) {
      return candidate;
    }
    const sourceEl = video.querySelector('source[src^="http"]');
    return sourceEl ? sourceEl.src : null;
  }

  async function refreshTabMedia(video) {
    const direct = collectDirectVideoUrl(video);
    const items = [];
    if (direct) {
      items.push({
        url: direct,
        kind: 'Video direto',
        title: document.title || direct.split('/').pop()?.split('?')[0] || 'video.mp4',
      });
    }

    try {
      const resp = await extApi.runtime.sendMessage({ type: 'GET_TAB_MEDIA' });
      if (resp && Array.isArray(resp.media)) {
        for (const m of resp.media) {
          if (!items.some((x) => x.url === m.url)) {
            items.push(m);
          }
        }
      }
    } catch {
      // Extension context invalidated or background asleep
    }

    cachedTabMedia = items;
    if (items.length > 1) {
      moreBtn.classList.add('visible');
    } else {
      moreBtn.classList.remove('visible');
    }

    menuEl.innerHTML = '';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'mdm-menu-item';
      row.title = item.url;
      row.textContent = `[${item.kind}] ${item.title}`;
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        menuOpen = false;
        menuEl.classList.remove('open');
        void sendDownload(item.url);
      });
      menuEl.appendChild(row);
    }
  }

  async function sendDownload(targetUrl) {
    if (!targetUrl) return;
    const prevText = mainLabel.textContent;
    mainLabel.textContent = 'Enviando...';
    try {
      const resp = await extApi.runtime.sendMessage({
        type: 'DOWNLOAD_MEDIA_URL',
        url: targetUrl,
        referrer: window.location.href,
      });
      mainLabel.textContent = resp && resp.ok ? 'Enviado!' : 'App fechado';
    } catch {
      mainLabel.textContent = 'App fechado';
    }
    setTimeout(() => {
      mainLabel.textContent = prevText || 'Baixar este video';
    }, 1500);
  }

  function positionForVideo(video) {
    const rect = video.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 100 || rect.bottom < 0 || rect.top > window.innerHeight) {
      hidePanel();
      return;
    }
    ensureAttached();
    host.style.top = `${Math.max(8, rect.top + 10)}px`;
    host.style.left = `${Math.max(8, rect.right - 170)}px`;
    host.style.display = 'block';
  }

  function showPanelForVideo(video) {
    if (!panelEnabled) return;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    activeVideo = video;
    positionForVideo(video);
    void refreshTabMedia(video);
  }

  function scheduleHide() {
    if (menuOpen) return;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hidePanel();
    }, 350);
  }

  function hidePanel() {
    activeVideo = null;
    menuOpen = false;
    menuEl.classList.remove('open');
    host.style.display = 'none';
  }

  host.addEventListener('mouseenter', () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  });
  host.addEventListener('mouseleave', () => scheduleHide());

  mainBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await refreshTabMedia(activeVideo);
    if (cachedTabMedia.length > 0) {
      await sendDownload(cachedTabMedia[0].url);
    } else {
      mainLabel.textContent = 'Nenhum stream ainda';
      setTimeout(() => {
        mainLabel.textContent = 'Baixar este video';
      }, 1500);
    }
  });

  moreBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await refreshTabMedia(activeVideo);
    menuOpen = !menuOpen;
    menuEl.classList.toggle('open', menuOpen);
  });

  function bindVideoElement(video) {
    if (video.dataset.mdmBound === '1') return;
    video.dataset.mdmBound = '1';
    video.addEventListener('mouseenter', () => showPanelForVideo(video));
    video.addEventListener('mousemove', () => {
      if (activeVideo !== video) showPanelForVideo(video);
    });
    video.addEventListener('mouseleave', () => scheduleHide());
  }

  function scanVideos() {
    const videos = document.querySelectorAll('video');
    videos.forEach(bindVideoElement);
  }

  loadSettings();
  scanVideos();

  const observer = new MutationObserver(() => scanVideos());
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.addEventListener(
    'scroll',
    () => {
      if (activeVideo && host.style.display === 'block') {
        positionForVideo(activeVideo);
      }
    },
    true
  );
})();

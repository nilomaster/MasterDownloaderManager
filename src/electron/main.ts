import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeFileChecksums } from '../core/checksum';
import { createDefaultConfig, DownloadEngine } from '../core/downloadEngine';
import { QueueScheduler } from '../core/queueScheduler';
import { BrowserId, DownloadOptions, DownloadProgress, EngineConfig } from '../core/types';
import { BrowserBridgeServer } from './browserBridge';
import {
  detectInstalledBrowsers,
  launchBrowserExtensionsPage,
  resolveExtensionDirectory,
} from './browserDetector';
import { ClipboardWatcher } from './clipboardWatcher';
import { cancelPendingShutdown, executeQueueCompleteAction } from './powerActions';
import { AppTray, createTrayIcon } from './tray';

let mainWindow: BrowserWindow | null = null;
let engine: DownloadEngine | null = null;
let appTray: AppTray | null = null;
let clipboardWatcher: ClipboardWatcher | null = null;
let browserBridge: BrowserBridgeServer | null = null;
let queueScheduler: QueueScheduler | null = null;
let currentConfig: EngineConfig = createDefaultConfig();
let isQuitting = false;

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'mdm-settings.json');
}

async function loadSavedConfig(): Promise<Partial<EngineConfig>> {
  try {
    const raw = await fs.readFile(getSettingsPath(), 'utf8');
    return JSON.parse(raw) as Partial<EngineConfig>;
  } catch {
    return {};
  }
}

async function saveConfigFile(config: EngineConfig): Promise<void> {
  await fs.mkdir(path.dirname(getSettingsPath()), { recursive: true });
  await fs.writeFile(getSettingsPath(), JSON.stringify(config, null, 2), 'utf8');
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showAndFocusWindow(): void {
  if (!mainWindow) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function openAddUrlInUi(url = ''): void {
  showAndFocusWindow();
  sendToRenderer('mdm:event:open-add-url', url);
}

async function setupEngine(): Promise<DownloadEngine> {
  const saved = await loadSavedConfig();
  const instance = new DownloadEngine(saved);
  await instance.init();
  currentConfig = instance.getConfig();

  instance.on('task-added', (record) => sendToRenderer('mdm:event:task-added', record));
  instance.on('task-progress', (progress) => sendToRenderer('mdm:event:task-progress', progress));
  instance.on('task-status', (status, record) =>
    sendToRenderer('mdm:event:task-status', { status, record })
  );
  instance.on('task-completed', (record) => sendToRenderer('mdm:event:task-completed', record));
  instance.on('task-error', (err, record) =>
    sendToRenderer('mdm:event:task-error', { message: err.message, record })
  );
  instance.on('task-removed', (id) => sendToRenderer('mdm:event:task-removed', id));
  instance.on('queue-state', (running) => {
    sendToRenderer('mdm:event:queue-state', running);
    appTray?.refreshMenu();
  });
  instance.on('queue-completed', () => {
    executeQueueCompleteAction(currentConfig.schedule.onQueueCompleteAction);
  });
  instance.on('bandwidth-limit', (payload) => {
    sendToRenderer('mdm:event:bandwidth-limit', payload);
  });

  return instance;
}

async function pauseAllDownloads(): Promise<void> {
  if (!engine) return;
  const active = engine
    .listDownloads()
    .filter((d) => d.status === 'downloading' || d.status === 'probing' || d.status === 'queued');
  await Promise.all(active.map((d) => engine!.pauseDownload(d.id)));
}

function registerIpcHandlers(): void {
  const getEngine = (): DownloadEngine => {
    if (!engine) {
      throw new Error('DownloadEngine is not initialized');
    }
    return engine;
  };

  ipcMain.handle('mdm:list-downloads', () => getEngine().listDownloads());

  ipcMain.handle('mdm:get-all-progress', () => {
    const current = getEngine();
    const result: Record<string, DownloadProgress> = {};
    for (const item of current.listDownloads()) {
      const prog = current.getProgress(item.id);
      if (prog) {
        result[item.id] = prog;
      }
    }
    return result;
  });

  ipcMain.handle('mdm:add-download', (_evt, options: DownloadOptions, startNow = true) =>
    getEngine().addDownload(options, startNow)
  );

  ipcMain.handle('mdm:start-download', (_evt, id: string) => getEngine().startDownload(id));
  ipcMain.handle('mdm:pause-download', (_evt, id: string) => getEngine().pauseDownload(id));
  ipcMain.handle('mdm:resume-download', (_evt, id: string) => getEngine().resumeDownload(id));
  ipcMain.handle(
    'mdm:refresh-url',
    (_evt, id: string, newUrl: string, resumeAfter = true) =>
      getEngine().updateDownloadUrl(id, newUrl, resumeAfter)
  );
  ipcMain.handle('mdm:compute-checksums', (_evt, filePath: string) =>
    computeFileChecksums(filePath)
  );
  ipcMain.handle('mdm:pause-all', () => pauseAllDownloads());

  ipcMain.handle('mdm:remove-download', (_evt, id: string, deleteFile = false) =>
    getEngine().removeDownload(id, deleteFile)
  );

  ipcMain.handle('mdm:start-queue', () => getEngine().startQueue());
  ipcMain.handle('mdm:stop-queue', () => getEngine().stopQueue());
  ipcMain.handle('mdm:is-queue-running', () => getEngine().isQueueRunning());
  ipcMain.handle('mdm:get-config', () => currentConfig);

  ipcMain.handle('mdm:save-config', async (_evt, partial: Partial<EngineConfig>) => {
    const merged = createDefaultConfig({
      ...currentConfig,
      ...partial,
    });
    currentConfig = merged;
    await saveConfigFile(merged);
    engine?.setAutoBandwidth(merged.autoBandwidth);
    engine?.setSpeedLimit(merged.maxSpeedBytesPerSec);
    engine?.updateProxyConfig(merged.proxy);
    queueScheduler?.updateConfig(merged.schedule);
    clipboardWatcher?.setCategories(merged.categories);
    clipboardWatcher?.setEnabled(merged.monitorClipboard);
    if (merged.enableBrowserIntegration) {
      await browserBridge?.start().catch(() => undefined);
    } else {
      await browserBridge?.stop().catch(() => undefined);
    }
    if (process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: merged.launchAtStartup,
        args: ['--hidden'],
      });
    }
    return merged;
  });

  ipcMain.handle('mdm:detect-browsers', () => detectInstalledBrowsers());

  ipcMain.handle('mdm:copy-extension-path', () => {
    const extDir = resolveExtensionDirectory(app.getAppPath());
    clipboard.writeText(extDir);
    return extDir;
  });

  ipcMain.handle('mdm:open-browser-extension-setup', async (_evt, browserId: BrowserId) => {
    const extDir = resolveExtensionDirectory(app.getAppPath());
    clipboard.writeText(extDir);
    const browsers = await detectInstalledBrowsers();
    const target = browsers.find((b) => b.id === browserId);
    if (!target) {
      return { launched: false, extensionDir: extDir, extensionsUrl: '' };
    }
    const launched = launchBrowserExtensionsPage(target);
    return { launched, extensionDir: extDir, extensionsUrl: target.extensionsUrl };
  });

  ipcMain.handle('mdm:select-folder', async (_evt, defaultPath?: string) => {
    if (!mainWindow) {
      return null;
    }
    const res = await dialog.showOpenDialog(mainWindow, {
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.handle('mdm:open-folder', async (_evt, targetPath: string) => {
    try {
      const stat = await fs.stat(targetPath);
      if (stat.isDirectory()) {
        await shell.openPath(targetPath);
      } else {
        shell.showItemInFolder(targetPath);
      }
    } catch {
      await shell.openPath(path.dirname(targetPath));
    }
  });

  ipcMain.handle('mdm:open-file', async (_evt, filePath: string) => {
    await shell.openPath(filePath);
  });

  ipcMain.handle('mdm:cancel-shutdown', () => {
    cancelPendingShutdown();
  });
}

async function createWindow(): Promise<void> {
  Menu.setApplicationMenu(null);

  const startHidden = process.argv.includes('--hidden');

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 680,
    minWidth: 880,
    minHeight: 520,
    show: false,
    title: 'Master Download Manager',
    icon: createTrayIcon(),
    backgroundColor: '#f5f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!startHidden) {
      mainWindow?.show();
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && currentConfig.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const indexPath = path.resolve(__dirname, '../renderer/index.html');
    await mainWindow.loadFile(indexPath);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  engine = await setupEngine();
  registerIpcHandlers();
  await createWindow();

  appTray = new AppTray({
    onShowWindow: () => showAndFocusWindow(),
    onAddUrl: () => openAddUrlInUi(''),
    onToggleQueue: () => {
      if (!engine) return;
      if (engine.isQueueRunning()) {
        void engine.stopQueue();
      } else {
        engine.startQueue();
      }
    },
    onPauseAll: () => void pauseAllDownloads(),
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
    isQueueRunning: () => engine?.isQueueRunning() ?? false,
  });
  appTray.init();

  clipboardWatcher = new ClipboardWatcher(currentConfig.categories, (detectedUrl) => {
    openAddUrlInUi(detectedUrl);
  });
  clipboardWatcher.setEnabled(currentConfig.monitorClipboard);

  browserBridge = new BrowserBridgeServer({
    port: currentConfig.browserBridgePort,
    getCategories: () => currentConfig.categories,
    getEnabledBrowsers: () => currentConfig.enabledBrowsers,
    onDownloadRequest: (payload) => {
      if (payload.autoStart && engine) {
        const headers: Record<string, string> = {};
        if (payload.referrer) {
          headers['Referer'] = payload.referrer;
        }
        void engine.addDownload(
          {
            url: payload.url,
            fileName: payload.fileName,
            userAgent: payload.userAgent,
            headers: Object.keys(headers).length > 0 ? headers : undefined,
          },
          true
        );
        return;
      }
      openAddUrlInUi(payload.url);
    },
  });
  if (currentConfig.enableBrowserIntegration) {
    void browserBridge.start().catch(() => undefined);
  }

  queueScheduler = new QueueScheduler(currentConfig.schedule, {
    onStartQueue: () => engine?.startQueue(),
    onStopQueue: () => void engine?.stopQueue(),
  });
  queueScheduler.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    } else {
      showAndFocusWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  engine?.destroy();
  queueScheduler?.stop();
  clipboardWatcher?.stop();
  void browserBridge?.stop();
  appTray?.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createDefaultConfig, DownloadEngine } from '../core/downloadEngine';
import { DownloadOptions, DownloadProgress, EngineConfig } from '../core/types';

let mainWindow: BrowserWindow | null = null;
let engine: DownloadEngine | null = null;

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

async function setupEngine(): Promise<DownloadEngine> {
  const saved = await loadSavedConfig();
  const instance = new DownloadEngine(saved);
  await instance.init();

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
  instance.on('queue-state', (running) => sendToRenderer('mdm:event:queue-state', running));

  return instance;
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

  ipcMain.handle('mdm:pause-all', async () => {
    const current = getEngine();
    const active = current
      .listDownloads()
      .filter((d) => d.status === 'downloading' || d.status === 'probing' || d.status === 'queued');
    await Promise.all(active.map((d) => current.pauseDownload(d.id)));
  });

  ipcMain.handle('mdm:remove-download', (_evt, id: string, deleteFile = false) =>
    getEngine().removeDownload(id, deleteFile)
  );

  ipcMain.handle('mdm:start-queue', () => getEngine().startQueue());
  ipcMain.handle('mdm:stop-queue', () => getEngine().stopQueue());
  ipcMain.handle('mdm:is-queue-running', () => getEngine().isQueueRunning());
  ipcMain.handle('mdm:get-config', () => getEngine().getConfig());

  ipcMain.handle('mdm:save-config', async (_evt, partial: Partial<EngineConfig>) => {
    const current = getEngine();
    const merged = createDefaultConfig({
      ...current.getConfig(),
      ...partial,
    });
    await saveConfigFile(merged);
    return merged;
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
}

async function createWindow(): Promise<void> {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 680,
    minWidth: 880,
    minHeight: 520,
    title: 'Master Download Manager',
    backgroundColor: '#f3f3f3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

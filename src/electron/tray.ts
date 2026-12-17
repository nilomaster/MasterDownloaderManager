import { Menu, NativeImage, nativeImage, Tray } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Generates a crisp 16x16 download-arrow PNG icon without external asset files
export function createTrayIcon(): NativeImage {
  const candidates = [
    process.resourcesPath ? path.resolve(process.resourcesPath, 'masterdownlaodermanager.ico') : '',
    path.resolve(__dirname, '../../build/masterdownlaodermanager.ico'),
  ].filter(Boolean);

  for (const icoPath of candidates) {
    if (existsSync(icoPath)) {
      const loaded = nativeImage.createFromPath(icoPath);
      if (!loaded.isEmpty()) {
        return loaded;
      }
    }
  }

  const width = 16;
  const height = 16;
  const raw = Buffer.alloc((width * 4 + 1) * height, 0);

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const rowStart = y * (width * 4 + 1) + 1;
    const idx = rowStart + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };

  // Blue circle/badge background
  for (let y = 1; y <= 14; y += 1) {
    for (let x = 1; x <= 14; x += 1) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      if (dx * dx + dy * dy <= 49) {
        setPixel(x, y, 37, 99, 235, 255);
      }
    }
  }

  // White downward arrow
  for (let y = 3; y <= 9; y += 1) {
    setPixel(7, y, 255, 255, 255, 255);
    setPixel(8, y, 255, 255, 255, 255);
  }
  for (let offset = 0; offset <= 3; offset += 1) {
    const y = 7 + offset;
    for (let x = 4 + offset; x <= 11 - offset; x += 1) {
      setPixel(x, y, 255, 255, 255, 255);
    }
  }
  // White bottom tray bar
  for (let x = 4; x <= 11; x += 1) {
    setPixel(x, 12, 255, 255, 255, 255);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  return nativeImage.createFromBuffer(png);
}

export interface TrayCallbacks {
  onShowWindow: () => void;
  onAddUrl: () => void;
  onToggleQueue: () => void;
  onPauseAll: () => void;
  onQuit: () => void;
  isQueueRunning: () => boolean;
}

export class AppTray {
  private tray: Tray | null = null;
  private readonly callbacks: TrayCallbacks;

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  init(): void {
    if (this.tray) {
      return;
    }

    this.tray = new Tray(createTrayIcon());
    this.tray.setToolTip('Master Download Manager');
    this.tray.on('double-click', () => {
      this.callbacks.onShowWindow();
    });
    this.refreshMenu();
  }

  refreshMenu(): void {
    if (!this.tray) {
      return;
    }

    const queueActive = this.callbacks.isQueueRunning();
    const menu = Menu.buildFromTemplate([
      {
        label: 'Abrir Master Download Manager',
        click: () => this.callbacks.onShowWindow(),
      },
      {
        label: 'Adicionar nova URL...',
        click: () => this.callbacks.onAddUrl(),
      },
      { type: 'separator' },
      {
        label: queueActive ? 'Parar fila' : 'Iniciar fila',
        click: () => this.callbacks.onToggleQueue(),
      },
      {
        label: 'Pausar todos os downloads',
        click: () => this.callbacks.onPauseAll(),
      },
      { type: 'separator' },
      {
        label: 'Sair',
        click: () => this.callbacks.onQuit(),
      },
    ]);

    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}

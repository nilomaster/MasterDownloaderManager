import { clipboard } from 'electron';
import path from 'node:path';
import { CategoryRule } from '../core/types';

export class ClipboardWatcher {
  private timer: NodeJS.Timeout | null = null;
  private lastText = '';
  private enabled = false;
  private trackedExtensions: Set<string>;
  private readonly onUrlDetected: (url: string) => void;

  constructor(categories: CategoryRule[], onUrlDetected: (url: string) => void) {
    this.trackedExtensions = this.buildExtensionSet(categories);
    this.onUrlDetected = onUrlDetected;
  }

  setCategories(categories: CategoryRule[]): void {
    this.trackedExtensions = this.buildExtensionSet(categories);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.start();
    } else {
      this.stop();
    }
  }

  start(): void {
    if (this.timer) {
      return;
    }
    // Snapshot current clipboard so pre-existing text does not trigger immediately on startup
    void Promise.resolve(clipboard.readText())
      .then((text) => {
        this.lastText = text.trim();
      })
      .catch(() => undefined);

    this.timer = setInterval(() => {
      if (!this.enabled) {
        return;
      }
      void this.poll();
    }, 800);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async poll(): Promise<void> {
    const raw = await Promise.resolve(clipboard.readText()).catch(() => '');
    const current = raw.trim();
    if (!current || current === this.lastText) {
      return;
    }
    this.lastText = current;

    if (this.isDownloadableUrl(current)) {
      this.onUrlDetected(current);
    }
  }

  private isDownloadableUrl(text: string): boolean {
    if (text.includes('\n') || text.includes('\r') || text.length > 2048) {
      return false;
    }

    let parsed: URL;
    try {
      parsed = new URL(text);
    } catch {
      return false;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const ext = path.posix.extname(parsed.pathname).toLowerCase();
    return ext.length > 0 && this.trackedExtensions.has(ext);
  }

  private buildExtensionSet(categories: CategoryRule[]): Set<string> {
    const set = new Set<string>();
    for (const cat of categories) {
      for (const ext of cat.extensions) {
        set.add(ext.toLowerCase());
      }
    }
    return set;
  }
}

import http from 'node:http';
import { BrowserId, CategoryRule } from '../core/types';

export interface BrowserDownloadPayload {
  url: string;
  fileName?: string;
  referrer?: string;
  userAgent?: string;
  autoStart?: boolean;
}

export interface BrowserBridgeOptions {
  port: number;
  getCategories: () => CategoryRule[];
  getEnabledBrowsers?: () => Record<BrowserId, boolean>;
  onDownloadRequest: (payload: BrowserDownloadPayload) => void;
}

export class BrowserBridgeServer {
  private server: http.Server | null = null;
  private readonly port: number;
  private readonly getCategories: () => CategoryRule[];
  private readonly getEnabledBrowsers?: () => Record<BrowserId, boolean>;
  private readonly onDownloadRequest: (payload: BrowserDownloadPayload) => void;
  private boundPort: number | null = null;

  constructor(options: BrowserBridgeOptions) {
    this.port = options.port;
    this.getCategories = options.getCategories;
    this.getEnabledBrowsers = options.getEnabledBrowsers;
    this.onDownloadRequest = options.onDownloadRequest;
  }

  getPort(): number | null {
    return this.boundPort;
  }

  async start(): Promise<number> {
    if (this.server) {
      return this.boundPort ?? this.port;
    }

    const server = http.createServer(async (req, res) => {
      // Allow browser extension origin to communicate with local desktop bridge
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const reqPath = (req.url ?? '/').split('?')[0];

      if (req.method === 'GET' && reqPath === '/ping') {
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, app: 'MasterDownloadManager', version: '0.1.0' }));
        return;
      }

      if (req.method === 'GET' && reqPath === '/config') {
        const extensions = this.getCategories().flatMap((c) => c.extensions);
        const enabledBrowsers = this.getEnabledBrowsers ? this.getEnabledBrowsers() : undefined;
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, extensions, enabledBrowsers }));
        return;
      }

      if (req.method === 'POST' && reqPath === '/download') {
        try {
          const body = await this.readJsonBody(req);
          if (!body || typeof body.url !== 'string' || !this.isHttpUrl(body.url)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Invalid or missing URL' }));
            return;
          }

          const payload: BrowserDownloadPayload = {
            url: body.url,
            fileName: typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : undefined,
            referrer: typeof body.referrer === 'string' && body.referrer.trim() ? body.referrer.trim() : undefined,
            userAgent: typeof body.userAgent === 'string' && body.userAgent.trim() ? body.userAgent.trim() : undefined,
            autoStart: body.autoStart === true,
          };

          this.onDownloadRequest(payload);
          res.statusCode = 202;
          res.end(JSON.stringify({ ok: true, accepted: true }));
          return;
        } catch (err) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid JSON payload',
            })
          );
          return;
        }
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: 'Not found' }));
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    this.server = server;
    const addr = server.address();
    this.boundPort = addr && typeof addr !== 'string' ? addr.port : this.port;
    return this.boundPort;
  }

  async stop(): Promise<void> {
    if (!this.server) {
      return;
    }
    const active = this.server;
    this.server = null;
    this.boundPort = null;
    await new Promise<void>((resolve) => {
      active.close(() => resolve());
    });
  }

  private isHttpUrl(raw: string): boolean {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  private readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;

      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > 64 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
        } catch {
          reject(new Error('Malformed JSON'));
        }
      });

      req.on('error', reject);
    });
  }
}

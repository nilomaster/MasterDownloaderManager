import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createProxyDispatcher } from '../core/proxyDispatcher';
import { DownloadEngine } from '../index';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

test('createProxyDispatcher respects mode and bypassList', () => {
  assert.equal(
    createProxyDispatcher(
      { mode: 'none', protocol: 'http', host: '127.0.0.1', port: 8080, bypassList: [] },
      'https://example.com/a.zip'
    ),
    undefined
  );

  assert.equal(
    createProxyDispatcher(
      {
        mode: 'manual',
        protocol: 'http',
        host: '10.0.0.1',
        port: 8080,
        bypassList: ['localhost', '*.local'],
      },
      'http://server.local/file.zip'
    ),
    undefined
  );

  const active = createProxyDispatcher(
    {
      mode: 'manual',
      protocol: 'socks5',
      host: '127.0.0.1',
      port: 1080,
      bypassList: ['localhost'],
    },
    'https://example.com/file.zip'
  );
  assert.ok(active !== undefined);
});

test('DownloadEngine downloads multi-connection file through authenticated HTTP proxy', async () => {
  const payload = randomBytes(256 * 1024 + 55);
  let proxyHits = 0;

  // Target origin server
  const targetServer = http.createServer((req, res) => {
    const total = payload.length;
    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const m = /bytes=(\d+)-(\d*)/i.exec(rangeHeader);
      if (m) {
        const start = Number.parseInt(m[1], 10);
        const end = m[2] ? Math.min(total - 1, Number.parseInt(m[2], 10)) : total - 1;
        const slice = payload.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(slice.length));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        res.end(slice);
        return;
      }
    }

    res.statusCode = 200;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(total));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(payload);
  });

  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
  const targetAddr = targetServer.address();
  assert.ok(targetAddr && typeof targetAddr !== 'string');

  const expectedProxyAuth =
    'Basic ' + Buffer.from('proxyuser:proxypass', 'utf8').toString('base64');

  // Simple HTTP forward proxy server
  const proxyServer = http.createServer((req, res) => {
    if (req.headers['proxy-authorization'] !== expectedProxyAuth) {
      res.statusCode = 407;
      res.setHeader('Proxy-Authenticate', 'Basic realm="Proxy"');
      res.end('Proxy Auth Required');
      return;
    }
    proxyHits += 1;

    const targetUrl = new URL(req.url ?? '/');
    const fwdHeaders = { ...req.headers };
    delete fwdHeaders['proxy-authorization'];

    const fwd = http.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: req.method,
        headers: fwdHeaders,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 200, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    req.pipe(fwd);
  });

  await new Promise<void>((resolve) => proxyServer.listen(0, '127.0.0.1', () => resolve()));
  const proxyAddr = proxyServer.address();
  assert.ok(proxyAddr && typeof proxyAddr !== 'string');

  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'mdm-proxy-'));

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws,
      tempDir: path.join(ws, '.temp'),
      defaultConnections: 2,
      minSegmentSizeBytes: 64 * 1024,
      proxy: {
        mode: 'manual',
        protocol: 'http',
        host: '127.0.0.1',
        port: proxyAddr.port,
        username: 'proxyuser',
        password: 'proxypass',
        bypassList: [],
      },
    });
    await engine.init();

    // Use lvh.me / 127.0.0.1 directly (bypassList is empty so 127.0.0.1 goes via proxy)
    const rec = await engine.addDownload({
      url: `http://127.0.0.1:${targetAddr.port}/proxied-file.zip`,
      connections: 2,
    });

    const completed = await engine.waitForDownload(rec.id);
    assert.equal(completed.status, 'completed');
    assert.ok(proxyHits >= 3, `Expected proxy to handle probe + segments, got ${proxyHits}`);
    const disk = await fs.readFile(completed.destinationPath);
    assert.equal(sha256(disk), sha256(payload));
    engine.destroy();
  } finally {
    await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
    await fs.rm(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

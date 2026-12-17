import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DownloadEngine } from '../index';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

interface TestServerOptions {
  payload: Buffer;
  supportRange?: boolean;
  supportHead?: boolean;
  chunkDelayMs?: number;
  chunkSize?: number;
  requiredAuth?: { username: string; password: string };
  contentDispositionName?: string;
}

async function startTestServer(opts: TestServerOptions): Promise<{
  baseUrl: string;
  rangeRequestsCount: () => number;
  close: () => Promise<void>;
}> {
  let rangeHits = 0;
  const supportRange = opts.supportRange ?? true;
  const supportHead = opts.supportHead ?? true;
  const chunkSize = opts.chunkSize ?? 64 * 1024;

  const server = http.createServer(async (req, res) => {
    if (opts.requiredAuth) {
      const expected =
        'Basic ' +
        Buffer.from(`${opts.requiredAuth.username}:${opts.requiredAuth.password}`, 'utf8').toString('base64');
      if (req.headers.authorization !== expected) {
        res.statusCode = 401;
        res.setHeader('WWW-Authenticate', 'Basic realm="Test"');
        res.end('Unauthorized');
        return;
      }
    }

    if (req.method === 'HEAD' && !supportHead) {
      res.statusCode = 405;
      res.end();
      return;
    }

    if (opts.contentDispositionName) {
      res.setHeader('Content-Disposition', `attachment; filename="${opts.contentDispositionName}"`);
    }

    const total = opts.payload.length;
    const rangeHeader = req.headers.range;

    if (supportRange && rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/i.exec(rangeHeader);
      if (match) {
        rangeHits += 1;
        const start = Number.parseInt(match[1], 10);
        const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;

        if (start >= total || start > end) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${total}`);
          res.end();
          return;
        }

        const slice = opts.payload.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(slice.length));

        if (req.method === 'HEAD') {
          res.end();
          return;
        }

        await streamBufferWithOptionalDelay(res, slice, chunkSize, opts.chunkDelayMs ?? 0);
        return;
      }
    }

    res.statusCode = 200;
    if (supportRange) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Content-Length', String(total));

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    await streamBufferWithOptionalDelay(res, opts.payload, chunkSize, opts.chunkDelayMs ?? 0);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind test server');
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    rangeRequestsCount: () => rangeHits,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function streamBufferWithOptionalDelay(
  res: http.ServerResponse,
  buf: Buffer,
  chunkSize: number,
  delayMs: number
): Promise<void> {
  if (delayMs <= 0) {
    res.end(buf);
    return;
  }

  let offset = 0;
  while (offset < buf.length && !res.destroyed) {
    const nextEnd = Math.min(buf.length, offset + chunkSize);
    res.write(buf.subarray(offset, nextEnd));
    offset = nextEnd;
    if (offset < buf.length) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  if (!res.destroyed) {
    res.end();
  }
}

async function createTempWorkspace(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mdm-test-'));
  return {
    root,
    cleanup: () => fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}

test('multi-connection download merges segments accurately and routes category folder', async () => {
  const payload = randomBytes(1024 * 1024 + 321); // ~1 MB
  const server = await startTestServer({
    payload,
    supportRange: true,
    contentDispositionName: 'archive-test.zip',
  });
  const ws = await createTempWorkspace();

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws.root,
      tempDir: path.join(ws.root, '.temp'),
      defaultConnections: 4,
      minSegmentSizeBytes: 64 * 1024,
    });
    await engine.init();

    const record = await engine.addDownload({
      url: `${server.baseUrl}/files/download`,
      connections: 4,
    });

    const completed = await engine.waitForDownload(record.id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.connections, 4);
    assert.equal(completed.category, 'compressed');
    assert.equal(completed.fileName, 'archive-test.zip');
    assert.ok(completed.destinationPath.includes(`${path.sep}Compressed${path.sep}`));
    assert.ok(server.rangeRequestsCount() >= 4);

    const diskData = await fs.readFile(completed.destinationPath);
    assert.equal(sha256(diskData), sha256(payload));
  } finally {
    await server.close();
    await ws.cleanup();
  }
});

test('fallback to single connection when server rejects HEAD and does not support Range', async () => {
  const payload = randomBytes(200 * 1024);
  const server = await startTestServer({
    payload,
    supportRange: false,
    supportHead: false,
  });
  const ws = await createTempWorkspace();

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws.root,
      tempDir: path.join(ws.root, '.temp'),
      defaultConnections: 8,
    });
    await engine.init();

    const record = await engine.addDownload({
      url: `${server.baseUrl}/installer.exe`,
    });

    const completed = await engine.waitForDownload(record.id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.connections, 1);
    assert.equal(completed.category, 'programs');

    const diskData = await fs.readFile(completed.destinationPath);
    assert.equal(sha256(diskData), sha256(payload));
  } finally {
    await server.close();
    await ws.cleanup();
  }
});

test('pause and resume across engine restart preserves integrity', async () => {
  const payload = randomBytes(512 * 1024);
  const server = await startTestServer({
    payload,
    supportRange: true,
    chunkSize: 16 * 1024,
    chunkDelayMs: 25,
  });
  const ws = await createTempWorkspace();

  try {
    const tempDir = path.join(ws.root, '.temp');
    const engine1 = new DownloadEngine({
      defaultDownloadDir: ws.root,
      tempDir,
      defaultConnections: 4,
      minSegmentSizeBytes: 32 * 1024,
    });
    await engine1.init();

    const record = await engine1.addDownload({
      url: `${server.baseUrl}/movie.mp4`,
      connections: 4,
    });

    // Wait briefly so some chunks arrive, then pause
    await new Promise((r) => setTimeout(r, 90));
    await engine1.pauseDownload(record.id);

    const pausedState = engine1.getDownload(record.id);
    assert.ok(pausedState);
    assert.equal(pausedState.status, 'paused');
    assert.ok(pausedState.downloadedBytes > 0);
    assert.ok(pausedState.downloadedBytes < payload.length);

    // Simulate application restart by creating a new DownloadEngine instance
    const engine2 = new DownloadEngine({
      defaultDownloadDir: ws.root,
      tempDir,
      defaultConnections: 4,
      minSegmentSizeBytes: 32 * 1024,
    });
    await engine2.init();

    await engine2.resumeDownload(record.id);
    const completed = await engine2.waitForDownload(record.id);

    assert.equal(completed.status, 'completed');
    assert.equal(completed.category, 'video');
    const diskData = await fs.readFile(completed.destinationPath);
    assert.equal(sha256(diskData), sha256(payload));
  } finally {
    await server.close();
    await ws.cleanup();
  }
});

test('supports Basic Authentication and queue concurrency limit', async () => {
  const payloadA = randomBytes(120 * 1024);
  const server = await startTestServer({
    payload: payloadA,
    supportRange: true,
    requiredAuth: { username: 'idm', password: 'secret' },
  });
  const ws = await createTempWorkspace();

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws.root,
      tempDir: path.join(ws.root, '.temp'),
      maxConcurrentDownloads: 1,
      defaultConnections: 2,
      minSegmentSizeBytes: 32 * 1024,
    });
    await engine.init();

    const rec1 = await engine.addDownload(
      {
        url: `${server.baseUrl}/doc1.pdf`,
        auth: { username: 'idm', password: 'secret' },
      },
      false
    );
    const rec2 = await engine.addDownload(
      {
        url: `${server.baseUrl}/doc2.pdf`,
        auth: { username: 'idm', password: 'secret' },
      },
      false
    );

    assert.equal(engine.listDownloads({ incompleteOnly: true }).length, 2);

    engine.startQueue();

    const [done1, done2] = await Promise.all([
      engine.waitForDownload(rec1.id),
      engine.waitForDownload(rec2.id),
    ]);

    assert.equal(done1.status, 'completed');
    assert.equal(done2.status, 'completed');
    assert.equal(done1.category, 'documents');
    assert.equal(engine.listDownloads({ completedOnly: true }).length, 2);

    const data1 = await fs.readFile(done1.destinationPath);
    const data2 = await fs.readFile(done2.destinationPath);
    assert.equal(sha256(data1), sha256(payloadA));
    assert.equal(sha256(data2), sha256(payloadA));
  } finally {
    await server.close();
    await ws.cleanup();
  }
});

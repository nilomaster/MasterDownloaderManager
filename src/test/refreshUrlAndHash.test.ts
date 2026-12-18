import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeFileChecksums, DownloadEngine } from '../index';

function digest(alg: 'md5' | 'sha256', buf: Buffer): string {
  return createHash(alg).update(buf).digest('hex');
}

test('computeFileChecksums returns exact MD5 and SHA-256 hashes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdm-hash-'));
  const filePath = path.join(dir, 'sample.bin');
  const data = randomBytes(256 * 1024 + 77);

  try {
    await fs.writeFile(filePath, data);
    const res = await computeFileChecksums(filePath);
    assert.equal(res.size, data.length);
    assert.equal(res.md5, digest('md5', data));
    assert.equal(res.sha256, digest('sha256', data));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('updateDownloadUrl replaces an expired URL and resumes without losing progress', async () => {
  const payload = randomBytes(1024 * 1024);
  const wrongPayload = randomBytes(100 * 1024);
  let oldLinkExpired = false;

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url ?? '/';
    if (reqUrl.startsWith('/expired-token') && oldLinkExpired) {
      res.statusCode = 403;
      res.end('Link expired');
      return;
    }

    const activeBuf = reqUrl.startsWith('/wrong-size') ? wrongPayload : payload;
    const total = activeBuf.length;
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const m = /bytes=(\d+)-(\d*)/i.exec(rangeHeader);
      if (m) {
        const start = Number.parseInt(m[1], 10);
        const end = m[2] ? Math.min(total - 1, Number.parseInt(m[2], 10)) : total - 1;
        const slice = activeBuf.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(slice.length));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        // Delay slightly on initial link so we can pause mid-transfer
        if (reqUrl.startsWith('/expired-token')) {
          let offset = 0;
          const step = 16 * 1024;
          while (offset < slice.length && !res.destroyed) {
            const next = Math.min(slice.length, offset + step);
            res.write(slice.subarray(offset, next));
            offset = next;
            if (offset < slice.length) {
              await new Promise((r) => setTimeout(r, 35));
            }
          }
          if (!res.destroyed) res.end();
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
    res.end(activeBuf);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'mdm-refresh-'));

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws,
      tempDir: path.join(ws, '.temp'),
      defaultConnections: 4,
      minSegmentSizeBytes: 32 * 1024,
    });
    await engine.init();

    const record = await engine.addDownload({
      url: `${baseUrl}/expired-token/file.iso`,
      connections: 4,
    });

    await new Promise((r) => setTimeout(r, 140));
    await engine.pauseDownload(record.id);
    oldLinkExpired = true;

    const paused = engine.getDownload(record.id);
    assert.ok(paused && paused.downloadedBytes > 0 && paused.downloadedBytes < payload.length);

    // Reject URL pointing to a different-sized file
    await assert.rejects(() =>
      engine.updateDownloadUrl(record.id, `${baseUrl}/wrong-size/file.iso`, false)
    );

    // Replace with fresh URL of the same file and resume
    await engine.updateDownloadUrl(record.id, `${baseUrl}/fresh-token/file.iso`, true);
    const completed = await engine.waitForDownload(record.id);

    assert.equal(completed.status, 'completed');
    const checks = await computeFileChecksums(completed.destinationPath);
    assert.equal(checks.sha256, digest('sha256', payload));
    engine.destroy();
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    await fs.rm(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

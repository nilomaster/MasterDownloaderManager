import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseMasterPlaylist } from '../core/hlsDownloader';
import { DownloadEngine } from '../index';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

test('parseMasterPlaylist selects the highest bandwidth variant', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    'low/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720',
    'high/index.m3u8',
  ].join('\n');

  const picked = parseMasterPlaylist(master, 'https://cdn.example.com/live/master.m3u8');
  assert.equal(picked, 'https://cdn.example.com/live/high/index.m3u8');
});

test('DownloadEngine downloads AES-128 encrypted HLS master playlist and merges into Video folder', async () => {
  const key = randomBytes(16);
  const segmentsPlain = [
    randomBytes(64 * 1024),
    randomBytes(48 * 1024),
    randomBytes(52 * 1024),
    randomBytes(33 * 1024),
  ];
  const expectedMerged = Buffer.concat(segmentsPlain);

  const encryptSegment = (plain: Buffer, seq: number): Buffer => {
    const iv = Buffer.alloc(16, 0);
    iv.writeUInt32BE(seq >>> 0, 12);
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    return Buffer.concat([cipher.update(plain), cipher.final()]);
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];

    if (reqPath === '/master.m3u8') {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.end(
        [
          '#EXTM3U',
          '#EXT-X-STREAM-INF:BANDWIDTH=500000',
          '/low.m3u8',
          '#EXT-X-STREAM-INF:BANDWIDTH=2000000',
          '/hd/playlist.m3u8',
        ].join('\n')
      );
      return;
    }

    if (reqPath === '/hd/playlist.m3u8') {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.end(
        [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-MEDIA-SEQUENCE:10',
          '#EXT-X-KEY:METHOD=AES-128,URI="/hd/enc.key"',
          '#EXTINF:4.0,',
          'seg0.ts',
          '#EXTINF:4.0,',
          'seg1.ts',
          '#EXTINF:4.0,',
          'seg2.ts',
          '#EXTINF:4.0,',
          'seg3.ts',
          '#EXT-X-ENDLIST',
        ].join('\n')
      );
      return;
    }

    if (reqPath === '/hd/enc.key') {
      res.end(key);
      return;
    }

    const segMatch = /^\/hd\/seg(\d)\.ts$/.exec(reqPath);
    if (segMatch) {
      const idx = Number.parseInt(segMatch[1], 10);
      res.setHeader('Content-Type', 'video/mp2t');
      res.end(encryptSegment(segmentsPlain[idx], 10 + idx));
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'mdm-hls-'));

  try {
    const engine = new DownloadEngine({
      defaultDownloadDir: ws,
      tempDir: path.join(ws, '.temp'),
      defaultConnections: 4,
    });
    await engine.init();

    const rec = await engine.addDownload({
      url: `${baseUrl}/master.m3u8`,
    });

    const completed = await engine.waitForDownload(rec.id);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.category, 'video');
    assert.equal(completed.fileName, 'master.ts');
    assert.ok(completed.destinationPath.includes(`${path.sep}Video${path.sep}`));

    const disk = await fs.readFile(completed.destinationPath);
    assert.equal(sha256(disk), sha256(expectedMerged));
    engine.destroy();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

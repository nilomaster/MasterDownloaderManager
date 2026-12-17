import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CATEGORIES } from '../core/categories';
import { BrowserBridgeServer, BrowserDownloadPayload } from '../electron/browserBridge';

test('BrowserBridgeServer responds to ping, config, and accepts valid download requests', async () => {
  const received: BrowserDownloadPayload[] = [];
  const bridge = new BrowserBridgeServer({
    port: 0,
    getCategories: () => DEFAULT_CATEGORIES,
    onDownloadRequest: (payload) => {
      received.push(payload);
    },
  });

  const port = await bridge.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const pingResp = await fetch(`${baseUrl}/ping`);
    assert.equal(pingResp.status, 200);
    const pingJson = (await pingResp.json()) as { ok: boolean; app: string };
    assert.equal(pingJson.ok, true);
    assert.equal(pingJson.app, 'MasterDownloadManager');

    const cfgResp = await fetch(`${baseUrl}/config`);
    assert.equal(cfgResp.status, 200);
    const cfgJson = (await cfgResp.json()) as { ok: boolean; extensions: string[] };
    assert.equal(cfgJson.ok, true);
    assert.ok(cfgJson.extensions.includes('.zip'));
    assert.ok(cfgJson.extensions.includes('.exe'));

    const dlResp = await fetch(`${baseUrl}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://example.com/setup.exe',
        fileName: 'setup.exe',
        referrer: 'https://example.com/',
        autoStart: true,
      }),
    });
    assert.equal(dlResp.status, 202);
    assert.equal(received.length, 1);
    assert.equal(received[0].url, 'https://example.com/setup.exe');
    assert.equal(received[0].autoStart, true);

    const badResp = await fetch(`${baseUrl}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'ftp://not-http.example/file.zip' }),
    });
    assert.equal(badResp.status, 400);
  } finally {
    await bridge.stop();
  }
});

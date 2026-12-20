import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';

const server = createApp();
let base: string;
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
test('HTTP shutdown closes active quote clients without waiting for them to leave', { timeout: 5000 }, async t => {
  const app = createApp();
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${(app.address() as AddressInfo).port}/api/quotes`;
  const clients = [new WebSocket(url), new WebSocket(url)];
  t.after(() => {
    clients.forEach(client => client.terminate());
    if (app.listening) app.close();
  });
  await Promise.all(clients.map(client => once(client, 'open')));
  const codes = clients.map(client => once(client, 'close').then(([code]) => code));
  const stopped = new Promise<void>((resolve, reject) => {
    app.close(error => error ? reject(error) : resolve());
  });
  assert.deepEqual(await Promise.all(codes), [1001, 1001]);
  await stopped;
  assert.equal(app.quotes.clients.size, 0);
});
test('health endpoint responds with status', async () => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});
test('unknown route returns 404', async () => {
  const response = await fetch(`${base}/missing`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Not found' });
});
test('built frontend supports SPA routes without masking API errors or missing assets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rofl-web-'));
  const old = process.env.WEB_DIST_DIR;
  process.env.WEB_DIST_DIR = directory;
  try {
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'index.html'), '<html>roflomarket</html>');
    await writeFile(join(directory, 'assets', 'app.js'), 'export {}');
    for (const path of ['/', '/account', '/login']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /text\/html/);
      assert.match(await response.text(), /roflomarket/);
    }
    const asset = await fetch(base + '/assets/app.js');
    assert.match(asset.headers.get('content-type') ?? '', /javascript/);
    assert.equal((await fetch(base + '/assets/missing.js')).status, 404);
    assert.equal((await fetch(base + '/api/missing')).status, 404);
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/account', { method: 'POST' })).status, 404);
  } finally {
    if (old === undefined) delete process.env.WEB_DIST_DIR; else process.env.WEB_DIST_DIR = old;
    await rm(directory, { recursive: true, force: true });
  }
});

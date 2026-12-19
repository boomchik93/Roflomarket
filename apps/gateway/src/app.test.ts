import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import type { AddressInfo } from 'node:net';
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

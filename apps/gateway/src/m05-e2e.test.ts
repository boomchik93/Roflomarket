import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';

test('M05: registration, trades, settlement and cancellation through the API', { skip: !process.env.DATABASE_URL }, async t => {
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const schema = 'm05_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  const server = createApp(pool);
  t.after(async () => {
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  for (const file of ['001_users_events.sql', '002_trades.sql', '003_event_lifecycle.sql', '003_history.sql', '004_profile.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  type Actor = { cookie: string; id: string };
  const get = (path: string, actor?: Actor) => fetch(root + path, { headers: actor ? { cookie: actor.cookie } : {} });
  const post = (path: string, data: unknown, actor?: Actor, key = randomUUID()) => fetch(root + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key,
      ...(actor ? { cookie: actor.cookie, 'x-expected-user-id': actor.id } : {}) }, body: JSON.stringify(data),
  });
  async function register(login: string): Promise<Actor> {
    const response = await post('/auth/register', { login, password: 'testing123' });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.user.balance, '1000');
    return { cookie: response.headers.get('set-cookie')!.split(';')[0], id: body.user.id };
  }
  const author = await register('m05_author');
  const player = await register('m05_player');
  assert.equal((await get('/me/history')).status, 401);
  assert.equal((await (await get('/auth/session', player)).json()).user.balance, '1000');

  async function event(question: string) {
    const data = { question, resolutionCriteria: 'Проверка результата', closesAt: '2099-01-01T00:00:00Z' };
    const key = randomUUID();
    const first = await post('/events', data, author, key);
    assert.equal(first.status, 201);
    const created = await first.json();
    const replay = await post('/events', data, author, key);
    assert.equal(replay.status, 201);
    assert.equal((await replay.json()).id, created.id);
    assert.equal((await post('/events', { ...data, question: 'Другой вопрос' }, author, key)).status, 409);
    return created.id as string;
  }
  async function buy(id: string, outcome: 'YES' | 'NO', amount: string, actor = player) {
    const quote = await post(`/events/${id}/quote`, { side: 'BUY', outcome, amount }, actor);
    assert.equal(quote.status, 200);
    const shares = (await quote.json()).shares as string;
    const order = { outcome, amount, expectedShares: shares };
    const key = randomUUID();
    const first = await post(`/events/${id}/buy`, order, actor, key);
    assert.equal(first.status, 200);
    const result = await first.json();
    const repeat = await post(`/events/${id}/buy`, order, actor, key);
    assert.equal(repeat.status, 200);
    assert.deepEqual(await repeat.json(), result);
    return { shares, order };
  }
  async function balance() { return (await (await get('/auth/session', player)).json()).user.balance; }
  async function history() { return (await (await get('/me/history?limit=50', player)).json()).items as Array<{ kind: string; amount: string; eventId: string }>; }

  await t.test('a winning position is paid once after the author resolves the event', async () => {
    const id = await event('M05: исход');
    const purchase = await buy(id, 'YES', '125');
    assert.equal(purchase.shares, '225');
    await buy(id, 'NO', '100', author);
    assert.equal(await balance(), '875');
    assert.equal((await post(`/events/${id}/close`, {}, player)).status, 403);
    assert.equal((await post(`/events/${id}/resolve`, { outcome: 'YES' }, author)).status, 409);
    assert.equal((await post(`/events/${id}/close`, {}, author)).status, 200);
    assert.equal((await post(`/events/${id}/buy`, purchase.order, player)).status, 409);
    assert.equal((await post(`/events/${id}/resolve`, { outcome: 'YES' }, player)).status, 403);
    const key = randomUUID();
    const result = await post(`/events/${id}/resolve`, { outcome: 'YES' }, author, key);
    assert.equal(result.status, 200);
    const resolved = await result.json();
    const replay = await post(`/events/${id}/resolve`, { outcome: 'YES' }, author, key);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), resolved);
    assert.equal((await post(`/events/${id}/resolve`, { outcome: 'NO' }, author, key)).status, 409);
    assert.equal((await post(`/events/${id}/resolve`, { outcome: 'YES' }, author)).status, 409);
    assert.equal(await balance(), '1100');
    assert.equal((await (await get('/auth/session', author)).json()).user.balance, '900');
    assert.deepEqual((await (await get('/me/positions', player)).json()).items, []);
    const payout = (await history()).filter(item => item.eventId === id && item.kind === 'PAYOUT');
    assert.equal(payout.length, 1);
    assert.equal(payout[0].amount, '225');
  });

  await t.test('cancellation returns net spending once and cannot be resolved afterwards', async () => {
    const id = await event('M05: отмена');
    const purchase = await buy(id, 'NO', '125');
    assert.equal(await balance(), '975');
    const quote = await post(`/events/${id}/quote`, { side: 'SELL', outcome: 'NO', shares: '100' }, player);
    assert.equal(quote.status, 200);
    const proceeds = (await quote.json()).amount as string;
    const sale = { outcome: 'NO', shares: '100', expectedAmount: proceeds };
    const saleKey = randomUUID();
    const firstSale = await post(`/events/${id}/sell`, sale, player, saleKey);
    assert.equal(firstSale.status, 200);
    const saleResult = await firstSale.json();
    const saleReplay = await post(`/events/${id}/sell`, sale, player, saleKey);
    assert.equal(saleReplay.status, 200);
    assert.deepEqual(await saleReplay.json(), saleResult);
    assert.equal(await balance(), String(975 + Number(proceeds)));
    assert.equal((await post(`/events/${id}/cancel`, {}, player)).status, 403);
    const key = randomUUID();
    const cancelled = await post(`/events/${id}/cancel`, {}, author, key);
    assert.equal(cancelled.status, 200);
    const result = await cancelled.json();
    const replay = await post(`/events/${id}/cancel`, {}, author, key);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), result);
    assert.equal((await post(`/events/${id}/resolve`, { outcome: 'NO' }, author)).status, 409);
    assert.equal((await post(`/events/${id}/buy`, purchase.order, player)).status, 409);
    assert.equal(await balance(), '1100');
    assert.deepEqual((await (await get('/me/positions', player)).json()).items, []);
    const refund = (await history()).filter(item => item.eventId === id && item.kind === 'REFUND');
    assert.equal(refund.length, 1);
    assert.equal(refund[0].amount, String(125 - Number(proceeds)));
    assert.equal((await history()).filter(item => item.eventId === id && item.kind === 'SELL').length, 1);
  });
});

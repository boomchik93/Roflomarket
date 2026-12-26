import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';

test('N03 public events API on PostgreSQL', { skip: !process.env.DATABASE_URL }, async t => {
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const schema = 'n03_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  const server = createApp(pool);
  t.after(async () => {
    server.close();
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  for (const file of ['001_users_events.sql', '002_trades.sql', '003_event_lifecycle.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/';
  const post = (path: string, data: unknown, cookie = '', key: string = randomUUID(), expectedUser?: string) =>
    fetch(root + path, { method: 'POST', headers: { cookie, 'idempotency-key': key,
      ...(expectedUser ? { 'x-expected-user-id': expectedUser } : {}),
      'content-type': 'application/json' }, body: JSON.stringify(data) });
  async function register(login: string) {
    const res = await post('auth/register', { login, password: 'testing123' });
    assert.equal(res.status, 201);
    return res.headers.get('set-cookie')!.split(';')[0];
  }
  const get = (suffix = '') => fetch(root + 'events' + suffix);
  assert.deepEqual(await (await get()).json(), { items: [], hasMore: false });
  for (const suffix of ['/invalid', '?page=-1', '?sort=other', '?filter=bad'])
    assert.equal((await get(suffix)).status, 400);
  const missing = await get('/' + randomUUID());
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'EVENT_NOT_FOUND');

  const cookie = await register('reader_1');
  const data = { question: 'Will it snow?', resolutionCriteria: 'City forecast',
    closesAt: new Date(Date.now() + 3600000).toISOString() };
  const created = await post('events', data, cookie);
  assert.equal(created.status, 201);
  const { id, creatorId } = await created.json();
  const detail = async () => (await get('/' + id)).json();
  const first = await detail();
  assert.equal(first.creatorLogin, 'reader_1');
  assert.equal(first.resolutionCriteria, data.resolutionCriteria);
  assert.equal(first.status, 'OPEN');
  assert.deepEqual(first.quotes.YES.multiplier, { numerator: '1000', denominator: '500' });
  assert.deepEqual((await (await get('?q=SNOW')).json()).items, [first]);
  assert.equal((await post('events/' + id + '/buy',
    { outcome: 'YES', amount: '125', expectedShares: '225' }, cookie, randomUUID(), creatorId)).status, 200);
  const updated = await detail();
  assert.deepEqual(updated.quotes.YES.unitPrice, { numerator: '625', denominator: '1025' });
  assert.deepEqual(updated.quotes.NO.multiplier, { numerator: '1025', denominator: '400' });
  const history = await (await get('/' + id + '/quote-history')).json();
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].YES, 1025 / 625);
  assert.equal(history.items[0].NO, 1025 / 400);

  await pool.query("UPDATE events SET closes_at=now() WHERE id=$1", [id]);
  const expired = await detail();
  assert.equal(expired.status, 'AWAITING_OUTCOME');
  assert.equal(expired.closedAt, expired.closesAt);
  assert.equal(expired.quotes, null);
  assert.deepEqual((await (await get('?filter=open')).json()).items, []);
  assert.equal((await post('events/' + id + '/resolve', {outcome:'YES'}, cookie)).status, 200);
  const result = await detail();
  assert.equal(result.outcome, 'YES');
  assert.equal(result.quotes, null);
  assert.deepEqual((await (await get('?filter=finished')).json()).items, [result]);

  await pool.query(`INSERT INTO events(id,creator_id,question,resolution_criteria,closes_at,status)
    SELECT gen_random_uuid(),$1,'Other','Rules',now(),'CANCELLED' FROM generate_series(1,13)`, [creatorId]);
  const one = await (await get('?q=Other')).json();
  const two = await (await get('?q=Other&page=2')).json();
  assert.equal(one.hasMore, true);
  assert.equal(two.hasMore, false);
  assert.equal(new Set([...one.items, ...two.items].map(e => e.id)).size, 13);
  assert.equal(two.items[0].quotes, null);
});

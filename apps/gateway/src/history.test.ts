import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';

test('history is private and paginates without losing equal timestamps', { skip: !process.env.DATABASE_URL }, async t => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const schema = 'm03_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema });
  const server = createApp(pool);
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  for (const file of ['001_users_events.sql', '002_trades.sql', '003_event_lifecycle.sql', '003_history.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  async function register(login: string) {
    const response = await fetch(root + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password: 'password123' }) });
    assert.equal(response.status, 201);
    return { cookie: response.headers.get('set-cookie')!.split(';')[0], user: (await response.json()).user };
  }
  const a = await register('history1');
  const b = await register('history2');
  await pool.query(`INSERT INTO account_entries (id,user_id,kind,amount,created_at)
    SELECT gen_random_uuid(), $1, 'BUY', -125, '2090-01-01T00:00:00.123456Z' FROM generate_series(1,3)`, [a.user.id]);
  const read = (cookie: string, query = '') => fetch(root + '/me/history' + query, { headers: { cookie } });
  assert.equal((await read('')).status, 401);
  assert.equal((await read(a.cookie, '?limit=0')).status, 400);
  assert.equal((await read(a.cookie, '?limit=1&limit=2')).status, 400);
  assert.equal((await read(a.cookie, '?cursor=invalid')).status, 400);
  const malformed = Buffer.from(JSON.stringify({ time: '2026-02-30T00:00:00.000000Z', id: randomUUID() })).toString('base64url');
  assert.equal((await read(a.cookie, '?cursor=' + malformed)).status, 400);
  const yearZero = Buffer.from(JSON.stringify({ time: '0000-01-01T00:00:00.000000Z', id: randomUUID() })).toString('base64url');
  const invalidYear = await read(a.cookie, '?cursor=' + yearZero);
  assert.equal(invalidYear.status, 400);
  assert.equal((await invalidYear.json()).error.field, 'cursor');
  const yearOne = Buffer.from(JSON.stringify({ time: '0001-01-01T00:00:00.000000Z', id: randomUUID() })).toString('base64url');
  assert.equal((await read(a.cookie, '?cursor=' + yearOne)).status, 200);
  const first = await (await read(a.cookie, '?limit=2')).json();
  const second = await (await read(a.cookie, '?limit=2&cursor=' + first.nextCursor)).json();
  assert.equal(first.ownerId, a.user.id);
  assert.equal(second.nextCursor, null);
  assert.equal(first.items.length, 2);
  assert.equal(second.items.length, 2);
  assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 4);
  assert.equal(first.items[0].amount, '-125');
  assert.equal(second.items[1].amount, '1000');
  assert.equal(first.items[0].createdAt, '2090-01-01T00:00:00.123456Z');
  const other = await (await read(b.cookie)).json();
  assert.equal(other.ownerId, b.user.id);
  assert.equal(other.items.length, 1);
  assert.equal(other.items[0].kind, 'initial');
  assert.notEqual(other.items[0].id, second.items[1].id);
  const empty = await (await read(b.cookie, '?limit=2&cursor=' + first.nextCursor)).json();
  assert.deepEqual(empty.items.map((item: { id: string }) => item.id), [other.items[0].id]);
  const beforeAll = Buffer.from(JSON.stringify({ time: '2000-01-01T00:00:00.000000Z', id: randomUUID() })).toString('base64url');
  assert.deepEqual((await (await read(a.cookie, '?cursor=' + beforeAll)).json()).items, []);
  const post = (path: string, data: unknown, key: string) => fetch(root + path, {
    method: 'POST', headers: { cookie: a.cookie, 'content-type': 'application/json',
      'idempotency-key': key, 'x-expected-user-id': a.user.id }, body: JSON.stringify(data),
  });
  const eventResponse = await post('/events', { question: 'Проверка события?', resolutionCriteria: 'По результату', closesAt: '2099-01-01T00:00:00Z' }, 'event');
  assert.equal(eventResponse.status, 201);
  const event = await eventResponse.json();
  const trade = await post(`/events/${event.id}/buy`, { outcome: 'YES', amount: '125', expectedShares: '225' }, 'trade');
  assert.equal(trade.status, 200);
  const history = await (await read(a.cookie, '?limit=50')).json();
  const entry = history.items.find((item: { eventId: string | null }) => item.eventId === event.id);
  assert.equal(entry.kind, 'BUY');
  assert.equal(entry.amount, '-125');
  assert.equal(entry.question, 'Проверка события?');
  assert.equal(entry.outcome, 'YES');
  assert.equal(entry.shares, '225');
  assert.equal((await post(`/events/${event.id}/close`, {}, 'close')).status, 200);
  assert.equal((await post(`/events/${event.id}/resolve`, { outcome: 'YES' }, 'resolve')).status, 200);
  const cancelled = await (await post('/events', {
    question: 'Будет ли дождь?', resolutionCriteria: 'По прогнозу', closesAt: '2099-01-01T00:00:00Z',
  }, 'another')).json();
  assert.equal((await post(`/events/${cancelled.id}/buy`, {
    outcome: 'NO', amount: '125', expectedShares: '225',
  }, 'buy')).status, 200);
  assert.equal((await post(`/events/${cancelled.id}/cancel`, {}, 'cancel')).status, 200);
  const settled = await (await read(a.cookie)).json();
  for (const expected of [
    { kind: 'PAYOUT', eventId: event.id, question: 'Проверка события?', amount: '225', outcome: 'YES' },
    { kind: 'REFUND', eventId: cancelled.id, question: 'Будет ли дождь?', amount: '125', outcome: null },
  ]) {
    const matches = settled.items.filter((item: { kind: string }) => item.kind === expected.kind);
    assert.equal(matches.length, 1);
    const { kind, eventId, question, amount, outcome, shares } = matches[0];
    assert.deepEqual({ kind, eventId, question, amount, outcome, shares }, { ...expected, shares: null });
  }
  assert.equal((await (await read(b.cookie)).json()).items.length, 1);
});

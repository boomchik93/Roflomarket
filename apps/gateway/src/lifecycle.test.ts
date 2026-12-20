import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { deadlineExpired, processDueEvents, transition, type Settlement } from './lifecycle.js';
import { HttpError } from './http-error.js';
import { trade } from './trades.js';
import { createApp } from './app.js';
import { once } from 'node:events';
import { WebSocket } from 'ws';

test('result deadline includes exactly 72 hours', () => {
  const start = new Date('2030-01-01T00:00:00.000Z').getTime();
  assert.equal(deadlineExpired(new Date(start), new Date(start + 72 * 3600000 - 1)), false);
  assert.equal(deadlineExpired(new Date(start), new Date(start + 72 * 3600000)), false);
  assert.equal(deadlineExpired(new Date(start), new Date(start + 72 * 3600000 + 1)), true);
});

test('S02 lifecycle, locking and transactional settlement adapter', { skip: !process.env.DATABASE_URL }, async t => {
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const schema = 's02_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  t.after(async () => { await pool.end(); await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); await admin.end(); });
  for (const file of ['001_users_events.sql', '002_trades.sql', '003_event_lifecycle.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  await pool.query('CREATE TABLE test_settlements (event_id uuid PRIMARY KEY, kind text NOT NULL)');
  const author = randomUUID(), outsider = randomUUID();
  for (const [id, login] of [[author, 'author01'], [outsider, 'other001']]) {
    await pool.query("INSERT INTO users (id,login,login_key,password_hash) VALUES ($1,$2,$2,'test')", [id, login]);
    await pool.query('INSERT INTO accounts (user_id,balance) VALUES ($1,1000)', [id]);
  }
  const authorToken = randomBytes(32).toString('hex'), outsiderToken = randomBytes(32).toString('hex');
  for (const [id, token] of [[author, authorToken], [outsider, outsiderToken]]) {
    await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,clock_timestamp()+interval '1 day')", [createHash('sha256').update(token).digest('hex'), id]);
  }
  const server = createApp(pool);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  async function event(offset: string) {
    const id = randomUUID();
    await pool.query(`INSERT INTO events(id,creator_id,question,resolution_criteria,closes_at) VALUES ($1,$2,'Q','C',clock_timestamp()+interval '${offset}')`, [id, author]);
    await pool.query('INSERT INTO event_banks(event_id,balance) VALUES ($1,500)', [id]);
    return id;
  }
  const mock: Settlement = async (client, id, action) => {
    await client.query('INSERT INTO test_settlements(event_id,kind) VALUES ($1,$2)', [id, action.kind]);
  };
  await t.test('automatic cancellation broadcasts the committed status exactly once', async t => {
    const id = await event('-73 hours');
    await pool.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=closes_at WHERE id=$1", [id]);
    const socket = new WebSocket(url.replace('http:', 'ws:') + '/api/quotes');
    t.after(() => socket.terminate());
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    const message = once(socket, 'message', { signal: AbortSignal.timeout(5000) });
    const changes: string[] = [];
    const notify = (eventId: string) => {
      changes.push(eventId);
      server.notifyStatus(eventId);
    };
    await processDueEvents(pool, async () => { throw new Error('retry'); }, notify);
    assert.deepEqual(changes, []);
    await pool.query('UPDATE events SET cancellation_retry_at=NULL WHERE id=$1', [id]);
    await processDueEvents(pool, mock, notify);
    assert.equal((await message)[0].toString(), 'status:' + id);
    assert.equal((await (await fetch(url + '/api/events/' + id)).json()).status, 'CANCELLED');
    await processDueEvents(pool, mock, notify);
    assert.deepEqual(changes, [id]);
  });
  await t.test('only author closes, replay is safe, and trade cannot happen after close', async () => {
    const id = await event('1 day');
    const wrongSession = await fetch(url + '/api/events/' + id + '/close', { method: 'POST', headers: {
      cookie: 'sid=' + authorToken, 'content-type': 'application/json', 'idempotency-key': 'mismatch', 'x-expected-user-id': outsider,
    }, body: '{}' });
    assert.equal(wrongSession.status, 409);
    assert.equal((await wrongSession.json()).error.code, 'SESSION_CHANGED');
    assert.equal((await pool.query('SELECT status FROM events WHERE id=$1', [id])).rows[0].status, 'OPEN');
    await assert.rejects(transition(pool, outsider, id, 'close', {}, 'foreign'), (e: unknown) => e instanceof HttpError && e.code === 'NOT_CREATOR');
    const [a, b] = await Promise.all([transition(pool, author, id, 'close', {}, 'same'), transition(pool, author, id, 'close', {}, 'same')]);
    assert.deepEqual(a, b);
    assert.equal(a.status, 'AWAITING_OUTCOME');
    assert.equal((await fetch(url + '/api/me/pending-results')).status, 401);
    const authorList = await (await fetch(url + '/api/me/pending-results', { headers: { cookie: 'sid=' + authorToken } })).json();
    const outsiderList = await (await fetch(url + '/api/me/pending-results', { headers: { cookie: 'sid=' + outsiderToken } })).json();
    assert.equal(authorList.userId, author);
    assert.equal(outsiderList.userId, outsider);
    assert.ok(authorList.items.some((item: { id: string }) => item.id === id));
    assert.equal(outsiderList.items.some((item: { id: string }) => item.id === id), false);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_notifications WHERE event_id=$1', [id])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM idempotency_keys WHERE operation=$1', ['close:' + id])).rows[0].n, 1);
    await assert.rejects(trade(pool, author, id, 'buy', { outcome: 'YES', amount: '1', expectedShares: '1' }, 'trade'), (e: unknown) => e instanceof HttpError && e.code === 'INVALID_STATE');
  });
  await t.test('a concurrent trade is fully included or rejected when the event closes', async () => {
    const id = await event('1 day');
    const [closed, purchase] = await Promise.allSettled([
      transition(pool, author, id, 'close', {}, 'close-race'),
      trade(pool, author, id, 'buy', { outcome: 'YES', amount: '1', expectedShares: '1' }, 'trade-race'),
    ]);
    assert.equal(closed.status, 'fulfilled');
    if (purchase.status === 'rejected') assert.equal(purchase.reason.code, 'INVALID_STATE');
    const row = (await pool.query('SELECT balance::int FROM event_banks WHERE event_id=$1', [id])).rows[0];
    const count = (await pool.query('SELECT count(*)::int AS n FROM trades WHERE event_id=$1', [id])).rows[0].n;
    assert.equal(row.balance, purchase.status === 'fulfilled' ? 501 : 500);
    assert.equal(count, purchase.status === 'fulfilled' ? 1 : 0);
  });
  await t.test('missing bank prevents false result and rolls back', async () => {
    const id = await event('1 day');
    await transition(pool, author, id, 'close', {}, 'close');
    await pool.query('DELETE FROM event_banks WHERE event_id=$1', [id]);
    await assert.rejects(transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'resolve'), (e: unknown) => e instanceof HttpError && e.code === 'MISSING_EVENT_BANK');
    assert.equal((await pool.query('SELECT status FROM events WHERE id=$1', [id])).rows[0].status, 'AWAITING_OUTCOME');
    const broken: Settlement = async (client, eventId) => {
      await client.query("INSERT INTO test_settlements(event_id,kind) VALUES ($1,'bad')", [eventId]);
      throw new Error('injected failure');
    };
    await assert.rejects(transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'fail', broken));
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 0);
    const result = await transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'ok', mock);
    assert.equal(result.status, 'RESOLVED');
    assert.equal((await transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'ok', mock)).outcome, 'YES');
    await assert.rejects(transition(pool, author, id, 'cancel', {}, 'cancel', mock), (e: unknown) => e instanceof HttpError && e.code === 'INVALID_STATE');
  });
  await t.test('concurrent confirmations and cancellation settle at most once', async () => {
    const id = await event('1 day');
    await transition(pool, author, id, 'close', {}, 'close');
    const results = await Promise.allSettled([
      transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'yes', mock),
      transition(pool, author, id, 'resolve', { outcome: 'NO' }, 'no', mock),
      transition(pool, author, id, 'cancel', {}, 'cancel', mock),
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    for (const result of results) if (result.status === 'rejected') assert.equal(result.reason.code, 'INVALID_STATE');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 1);
    assert.ok(['RESOLVED', 'CANCELLED'].includes((await pool.query('SELECT status FROM events WHERE id=$1', [id])).rows[0].status));
  });
  await t.test('outcome is accepted before deadline and rejected after deadline', async () => {
    const before = await event('-1 day'), after = await event('-4 days');
    await pool.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=clock_timestamp()-interval '71 hours 59 minutes' WHERE id=$1", [before]);
    await pool.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=clock_timestamp()-interval '72 hours 1 minute' WHERE id=$1", [after]);
    assert.equal((await transition(pool, author, before, 'resolve', { outcome: 'NO' }, 'before', mock)).status, 'RESOLVED');
    await assert.rejects(transition(pool, author, after, 'resolve', { outcome: 'NO' }, 'after', mock), (e: unknown) => e instanceof HttpError && e.code === 'INVALID_STATE');
    await pool.query('DELETE FROM event_banks WHERE event_id=$1', [after]);
    await pool.query('DELETE FROM events WHERE id=$1', [after]);
  });
  await t.test('delayed worker preserves scheduled close and retries failed cancellation', async () => {
    const id = await event('-73 hours');
    const failingSettlement: Settlement = async (client, eventId) => {
      await client.query("INSERT INTO test_settlements(event_id,kind) VALUES ($1,'partial')", [eventId]);
      throw new Error('injected partial cancellation failure');
    };
    const attempt = await processDueEvents(pool, failingSettlement);
    assert.ok(attempt.errors.length > 0);
    let row = (await pool.query('SELECT status,closed_at,closes_at FROM events WHERE id=$1', [id])).rows[0];
    assert.equal(row.status, 'AWAITING_OUTCOME');
    assert.equal(row.closed_at.toISOString(), row.closes_at.toISOString());
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_notifications WHERE event_id=$1', [id])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 0);
    await pool.query("UPDATE events SET cancellation_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
    await processDueEvents(pool, mock);
    row = (await pool.query('SELECT status FROM events WHERE id=$1', [id])).rows[0];
    assert.equal(row.status, 'CANCELLED');
    await processDueEvents(pool, mock);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 1);
  });
  await t.test('simultaneous workers do not process the same event twice', async () => {
    const id = await event('-73 hours');
    const results = await Promise.all([processDueEvents(pool, mock), processDueEvents(pool, mock)]);
    assert.equal(results.flatMap(result => result.errors).length, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_notifications WHERE event_id=$1', [id])).rows[0].n, 1);
  });
  await t.test('100 failing cancellations do not starve the next event', async () => {
    const ids = Array.from({ length: 101 }, () => randomUUID());
    await pool.query(`INSERT INTO events(id,creator_id,question,resolution_criteria,closes_at,status,closed_at)
      SELECT id,$1,'Q','C',clock_timestamp()-interval '73 hours','AWAITING_OUTCOME',clock_timestamp()-interval '73 hours'
      FROM unnest($2::uuid[]) AS id`, [author, ids]);
    const alwaysFails: Settlement = async () => { throw new Error('injected failure'); };
    const first = await processDueEvents(pool, alwaysFails);
    assert.equal(first.errors.length, 100);
    const second = await processDueEvents(pool, mock);
    assert.equal(second.processed, 1);
    assert.equal(second.errors.length, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM events WHERE id=ANY($1::uuid[]) AND status='CANCELLED'", [ids])).rows[0].n, 1);
    await pool.query("UPDATE events SET cancellation_retry_at=clock_timestamp()-interval '1 second' WHERE id=ANY($1::uuid[]) AND status='AWAITING_OUTCOME'", [ids]);
    const retry = await processDueEvents(pool, mock);
    assert.equal(retry.processed, 100);
    assert.equal(retry.errors.length, 0);
  });
});

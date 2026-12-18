import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { processDueEvents, transition, type Settlement } from './lifecycle.js';
import { HttpError } from './http-error.js';
import { trade } from './trades.js';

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
  async function event(offset: string) {
    const id = randomUUID();
    await pool.query(`INSERT INTO events(id,creator_id,question,resolution_criteria,closes_at) VALUES ($1,$2,'Q','C',clock_timestamp()+interval '${offset}')`, [id, author]);
    await pool.query('INSERT INTO event_banks(event_id,balance) VALUES ($1,500)', [id]);
    return id;
  }
  const mock: Settlement = async (client, id, action) => {
    await client.query('INSERT INTO test_settlements(event_id,kind) VALUES ($1,$2)', [id, action.kind]);
  };
  await t.test('only author closes, replay is safe, and trade cannot happen after close', async () => {
    const id = await event('1 day');
    await assert.rejects(transition(pool, outsider, id, 'close', {}, 'foreign'), (e: unknown) => e instanceof HttpError && e.code === 'NOT_CREATOR');
    const [a, b] = await Promise.all([transition(pool, author, id, 'close', {}, 'same'), transition(pool, author, id, 'close', {}, 'same')]);
    assert.deepEqual(a, b);
    assert.equal(a.status, 'AWAITING_OUTCOME');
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
  await t.test('missing settlement prevents false result and rolls back', async () => {
    const id = await event('1 day');
    await transition(pool, author, id, 'close', {}, 'close');
    await assert.rejects(transition(pool, author, id, 'resolve', { outcome: 'YES' }, 'resolve'), (e: unknown) => e instanceof HttpError && e.code === 'SETTLEMENT_UNAVAILABLE');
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
  await t.test('delayed worker preserves scheduled close and retries failed cancellation', async () => {
    const id = await event('-73 hours');
    const attempt = await processDueEvents(pool);
    assert.ok(attempt.errors.length > 0);
    let row = (await pool.query('SELECT status,closed_at,closes_at FROM events WHERE id=$1', [id])).rows[0];
    assert.equal(row.status, 'AWAITING_OUTCOME');
    assert.equal(row.closed_at.toISOString(), row.closes_at.toISOString());
    await processDueEvents(pool, mock);
    row = (await pool.query('SELECT status FROM events WHERE id=$1', [id])).rows[0];
    assert.equal(row.status, 'CANCELLED');
    await processDueEvents(pool, mock);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM test_settlements WHERE event_id=$1', [id])).rows[0].n, 1);
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';
import { once } from 'node:events';
import { WebSocket } from 'ws';

test('A01 trading API on PostgreSQL', { skip: !process.env.DATABASE_URL }, async t => {
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const schema = 'a01_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  const server = createApp(pool);
  t.after(async () => {
    server.close();
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  for (const file of ['001_users_events.sql', '002_trades.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/';
  const owners = new Map<string, string>();
  const post = (path: string, data: unknown, cookie = '', key: string = randomUUID(),
    expectedUser = owners.get(cookie)) =>
    fetch(root + path, { method: 'POST', headers: { cookie, 'idempotency-key': key,
      ...(expectedUser ? { 'x-expected-user-id': expectedUser } : {}),
      'content-type': 'application/json' }, body: JSON.stringify(data) });
  async function register(login: string) {
    const res = await post('auth/register', { login, password: 'testing123' });
    assert.equal(res.status, 201);
    const cookie = res.headers.get('set-cookie')!.split(';')[0];
    owners.set(cookie, (await res.json()).user.id);
    return cookie;
  }
  const a = await register('trader_1'), b = await register('trader_2');
  async function market() {
    const res = await post('events', { question: 'Snow?', resolutionCriteria: 'Forecast',
      closesAt: '2099-01-01T00:00:00Z' }, a);
    assert.equal(res.status, 201);
    return 'events/' + (await res.json()).id + '/';
  }
  const positions = (cookie: string) => fetch(root + 'me/positions', { headers: { cookie } });
  const buy = { outcome: 'YES', amount: '125', expectedShares: '225' };
  const path = await market();
  const id = path.split('/')[1];

  await t.test('rejects guests, invalid amounts, forged fields and missing keys', async () => {
    assert.equal((await positions('')).status, 401);
    assert.equal((await post(path + 'buy', buy)).status, 401);
    for (const amount of ['0', '-1', '1.5', '01', 125]) {
      assert.equal((await post(path + 'buy', { ...buy, amount }, a)).status, 400);
    }
    assert.equal((await post(path + 'buy', { ...buy, userId: 'other' }, a)).status, 400);
    assert.equal((await post(path + 'buy', buy, a, '')).status, 400);
    const quote = await post(path + 'quote', { side: 'BUY', outcome: 'YES', amount: '1' }, a);
    assert.equal((await quote.json()).zeroProfit, true);
    assert.deepEqual(await (await positions(a)).json(), { items: [] });
  });

  await t.test('an order cannot switch accounts between quote and execution', async () => {
    const quote = { side: 'BUY', outcome: 'YES', amount: '125' };
    assert.equal((await post(path + 'quote', quote, a)).status, 200);
    for (const [action, body] of [
      ['quote', quote], ['buy', buy], ['sell', { outcome: 'YES', shares: '225', expectedAmount: '125' }],
    ] as const) {
      const missing = await post(path + action, body, b, 'switch', '');
      assert.equal(missing.status, 400);
      assert.equal((await missing.json()).error.field, 'X-Expected-User-Id');
      const switched = await post(path + action, body, b, 'switch', owners.get(a));
      assert.equal(switched.status, 409);
      assert.equal((await switched.json()).error.code, 'SESSION_CHANGED');
    }
    assert.equal((await pool.query('SELECT * FROM trades')).rowCount, 0);
    assert.equal((await pool.query('SELECT * FROM accounts WHERE balance <> 1000')).rowCount, 0);
  });

  await t.test('two clients see a committed purchase, retries debit once and changed terms require reconfirmation', async t => {
    const clients = [1, 2].map(() => new WebSocket(root.replace('http:', 'ws:') + 'quotes'));
    t.after(() => clients.forEach(client => client.terminate()));
    await Promise.all(clients.map(client => once(client, 'open', { signal: AbortSignal.timeout(5000) })));
    const messages = Promise.all(clients.map(client => once(client, 'message', { signal: AbortSignal.timeout(5000) })));
    const responses = await Promise.all([1, 2].map(() => post(path + 'buy', buy, a, 'retry')));
    for (const [message] of await messages) assert.equal(message.toString(), id);
    const first = await responses[0].json();
    assert.equal(first.balance, '875');
    assert.deepEqual(await responses[1].json(), first);
    const wrongOwner = await post(path + 'buy', buy, a, 'retry', owners.get(b));
    assert.equal(wrongOwner.status, 409);
    assert.equal((await wrongOwner.json()).error.code, 'SESSION_CHANGED');
    const conflict = await post(path + 'buy', { ...buy, outcome: 'NO' }, a, 'retry');
    assert.equal((await conflict.json()).error.code, 'KEY_REUSED');
    const changed = await post(path + 'buy', buy, b, 'retry');
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).quote.shares, '191');
    const detailed = root + 'me/positions?include=question';
    const ownPositions = await fetch(detailed, { headers: { cookie: a, 'x-expected-user-id': owners.get(a)! } });
    assert.deepEqual(await ownPositions.json(), {
      items: [{ eventId: id, question: 'Snow?', outcome: 'YES', shares: '225' }],
    });
    const switchedPositions = await fetch(detailed, { headers: { cookie: a, 'x-expected-user-id': owners.get(b)! } });
    assert.equal(switchedPositions.status, 409);
    assert.equal((await switchedPositions.json()).error.code, 'SESSION_CHANGED');
    assert.equal((await fetch(detailed)).status, 401);
    assert.deepEqual(await (await positions(b)).json(), { items: [] });
  });

  await t.test('partial sale, zero payout, opposite outcome and balanced entries', async () => {
    const sell = { outcome: 'YES', shares: '100', expectedAmount: '78' };
    assert.equal((await post(path + 'sell', sell, b)).status, 409);
    assert.equal((await post(path + 'buy', { ...buy, amount: '375', expectedShares: '525' }, b)).status, 200);
    const result = await (await post(path + 'sell', sell, a)).json();
    assert.equal(result.balance, '953');
    assert.equal(result.position, '125');
    const zero = await post(path + 'sell', { ...sell, shares: '1', expectedAmount: '1' }, a);
    assert.equal((await zero.json()).error.code, 'ZERO_PROCEEDS');
    const no = await post(path + 'buy', { outcome: 'NO', amount: '78', expectedShares: '283' }, b);
    assert.equal(no.status, 200);
    assert.deepEqual(await (await positions(a)).json(), { items: [{ eventId: id, outcome: 'YES', shares: '125' }] });
    assert.equal((await pool.query('SELECT balance FROM event_banks WHERE event_id=$1', [id])).rows[0].balance, '1000');
    const entries = await pool.query(`
      SELECT t.id FROM trades t JOIN account_entries a USING(id) JOIN event_entries e USING(id)
      WHERE a.amount=-e.amount AND abs(a.amount)=t.amount AND a.user_id=t.user_id AND e.event_id=t.event_id`);
    assert.equal(entries.rowCount, 4);
  });

  await t.test('closure blocks new trades but allows replay', async () => {
    await pool.query("UPDATE events SET status='AWAITING_OUTCOME' WHERE id=$1", [id]);
    assert.equal((await post(path + 'buy', buy, a, 'retry')).status, 200);
    assert.equal((await (await post(path + 'buy', buy, a)).json()).error.code, 'INVALID_STATE');
    await pool.query("UPDATE events SET status='OPEN', closes_at=now() WHERE id=$1", [id]);
    assert.equal((await (await post(path + 'buy', buy, a)).json()).error.code, 'INVALID_STATE');
  });

  await t.test('a trade waiting on the event lock sees the committed closure', async () => {
    const p = await market();
    const eventId = p.split('/')[1];
    const closer = await pool.connect();
    try {
      await closer.query('BEGIN');
      await closer.query("UPDATE events SET status='AWAITING_OUTCOME' WHERE id=$1", [eventId]);
      const pending = post(p + 'buy', buy, a);
      const deadline = Date.now() + 5000;
      while (true) {
        await closer.query('SELECT pg_stat_clear_snapshot()');
        const blocked = await closer.query(`
          SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))`);
        if (blocked.rowCount) break;
        assert.ok(Date.now() < deadline, 'trade did not wait for closure');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      await closer.query('COMMIT');
      assert.equal((await (await pending).json()).error.code, 'INVALID_STATE');
      assert.equal((await pool.query('SELECT * FROM trades WHERE event_id=$1', [eventId])).rowCount, 0);
    } finally {
      closer.release(true);
    }
  });

  await t.test('full NO sale restores the wallet and removes the active position', async () => {
    const p = await market();
    const user = await register('trader_4');
    const purchase = await post(p + 'buy', { ...buy, outcome: 'NO' }, user);
    assert.deepEqual((await purchase.json()).unitPrice, { numerator: '500', denominator: '1000' });
    const sale = await post(p + 'sell', { outcome: 'NO', shares: '225', expectedAmount: '125' }, user);
    assert.equal((await sale.json()).balance, '1000');
    assert.deepEqual(await (await positions(user)).json(), { items: [] });
  });

  await t.test('concurrent sales cannot oversell', async () => {
    const p = await market();
    assert.equal((await post(p + 'buy', buy, a)).status, 200);
    const orders = await Promise.all(['150', '200'].map(async shares => {
      const quote = await post(p + 'quote', { side: 'SELL', shares, outcome: 'YES' }, a);
      return { outcome: 'YES', shares, expectedAmount: (await quote.json()).amount };
    }));
    const results = await Promise.all(orders.map(order => post(p + 'sell', order, a)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal((await results.find(r => r.status === 409)!.json()).error.code, 'INSUFFICIENT_SHARES');
  });

  await t.test('one wallet, two concurrent markets', async () => {
    const c = await register('trader_3');
    const markets = [await market(), await market()];
    const orders = await Promise.all(markets.map(p => post(p + 'buy',
      { outcome: 'NO', amount: '600', expectedShares: '872' }, c)));
    assert.deepEqual(orders.map(r => r.status).sort(), [200, 409]);
    assert.equal((await orders.find(r => r.status === 200)!.json()).balance, '400');
    assert.equal((await orders.find(r => r.status === 409)!.json()).error.code, 'INSUFFICIENT_FUNDS');
  });

  await t.test('PostgreSQL bigint boundary applies to inputs and resulting balances', async () => {
    const max = 9223372036854775807n;
    const p = await market();
    const eventId = p.split('/')[1];
    const user = await register('trader_5');
    const account = "SELECT id FROM users WHERE login='trader_5'";
    await pool.query('UPDATE event_banks SET balance=$1 WHERE event_id=$2', [max - 125n, eventId]);
    const order = { ...buy, expectedShares: '249' };
    assert.equal((await post(p + 'buy', order, user)).status, 200);
    const sale = { outcome: 'YES', shares: '249', expectedAmount: '124' };
    await pool.query(`UPDATE accounts SET balance=$1 WHERE user_id=(${account})`, [max]);
    for (const [action, body] of [
      ['buy', order], ['sell', sale],
      ['quote', { side: 'BUY', outcome: 'YES', amount: '125' }],
      ['quote', { side: 'SELL', outcome: 'YES', shares: '249' }],
    ] as const) {
      const res = await post(p + action, body, user);
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error.code, 'TRADE_OUT_OF_RANGE');
    }
    assert.equal((await pool.query('SELECT id FROM trades WHERE event_id=$1', [eventId])).rowCount, 1);
    assert.equal((await pool.query('SELECT balance FROM event_banks WHERE event_id=$1', [eventId])).rows[0].balance, String(max));
    assert.equal((await pool.query(`SELECT balance FROM accounts WHERE user_id=(${account})`)).rows[0].balance, String(max));
    for (const [action, body, field] of [
      ['buy', order, 'amount'], ['buy', order, 'expectedShares'],
      ['sell', sale, 'shares'], ['sell', sale, 'expectedAmount'],
    ] as const) {
      const res = await post(p + action, { ...body, [field]: String(max + 1n) }, user);
      assert.equal(res.status, 400);
      assert.equal((await res.json()).error.field, field);
    }
  });

  await t.test('failure on the final insert rolls back money, position and journal', async () => {
    const p = await market();
    await pool.query("ALTER TABLE idempotency_keys ADD CONSTRAINT fail_test CHECK (key <> 'fail')");
    assert.equal((await post(p + 'buy', buy, b, 'fail')).status, 503);
    await pool.query('ALTER TABLE idempotency_keys DROP CONSTRAINT fail_test');
    const eventId = p.split('/')[1];
    assert.equal((await pool.query('SELECT * FROM trades WHERE event_id=$1', [eventId])).rowCount, 0);
    assert.equal((await pool.query('SELECT * FROM event_entries WHERE event_id=$1', [eventId])).rowCount, 1);
    const retry = await (await post(p + 'buy', buy, b, 'fail')).json();
    assert.equal(retry.balance, '422');
    assert.equal(retry.position, '225');
  });
});

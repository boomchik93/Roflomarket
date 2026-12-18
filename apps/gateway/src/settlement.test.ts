import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { processDueEvents, transition } from './lifecycle.js';
import { trade } from './trades.js';

test('A02 settlement on PostgreSQL', { skip: !process.env.DATABASE_URL }, async t => {
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const schema = 'a02_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  t.after(async () => {
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  for (const file of ['001_users_events.sql', '002_trades.sql', '003_event_lifecycle.sql']) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }

  async function market(count: number) {
    const id = randomUUID();
    const users = Array.from({ length: count }, () => randomUUID());
    for (const user of users) {
      await pool.query("INSERT INTO users(id,login,login_key,password_hash) VALUES ($1,$2,$2,'test')", [user, user]);
      await pool.query('INSERT INTO accounts VALUES ($1,1000)', [user]);
    }
    const author = users[0];
    await pool.query(`INSERT INTO events(id,creator_id,question,resolution_criteria,closes_at)
      VALUES ($1,$2,'Q','C',now()+interval '1 day')`, [id, author]);
    await pool.query('INSERT INTO event_banks VALUES ($1,500)', [id]);
    await pool.query("INSERT INTO event_entries VALUES (gen_random_uuid(),$1,'initial_reserve',500)", [id]);
    const buy = (i: number, outcome: string, amount: string, expectedShares: string) =>
      trade(pool, users[i], id, 'buy', { outcome, amount, expectedShares }, randomUUID());
    const sell = (i: number, outcome: string, shares: string, expectedAmount: string) =>
      trade(pool, users[i], id, 'sell', { outcome, shares, expectedAmount }, randomUUID());
    const balances = async () => (await pool.query(`SELECT balance::int FROM accounts
      WHERE user_id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[],user_id)`, [users])).rows.map(r => r.balance);
    const close = () => transition(pool, author, id, 'close', {}, 'close');
    const finish = (outcome?: string, user = author) => outcome
      ? transition(pool, user, id, 'resolve', { outcome }, 'resolve')
      : transition(pool, user, id, 'cancel', {}, 'cancel');
    return { id, users, buy, sell, balances, close, finish };
  }

  async function checkLedger(id: string, adjustment: number, credits: number) {
    const { rows } = await pool.query(`
      SELECT b.balance::int, sum(e.amount)::int AS net,
        (SELECT count(*)::int FROM positions WHERE event_id=$1) AS positions,
        sum(e.amount) FILTER (WHERE e.kind IN ('WITHDRAWAL','SERVICE_TOP_UP'))::int AS adjustment,
        count(*) FILTER (WHERE e.kind IN ('PAYOUT','REFUND') AND a.kind=e.kind AND a.amount=-e.amount)::int AS credits
      FROM event_banks b JOIN event_entries e USING(event_id)
      LEFT JOIN account_entries a ON a.id=e.id WHERE b.event_id=$1 GROUP BY b.balance`, [id]);
    assert.deepEqual(rows, [{ balance: 0, net: 0, positions: 0, adjustment, credits }]);
  }

  // Section 11 of docs/market-model.md, using actual A01 trades.
  for (const result of ['YES', 'NO', 'cancel', 'automatic']) {
    await t.test(result + ' with profitable sales', async () => {
      const m = await market(result === 'automatic' ? 6 : 4);
      await m.buy(0, 'YES', '500', '750');
      await m.buy(1, 'YES', '1000', '1125');
      await m.sell(0, 'YES', '750', '684');
      await m.buy(2, 'NO', '500', '1452');
      await m.buy(3, 'NO', '1000', '1215');
      await m.sell(2, 'NO', '1452', '1142');
      if (result === 'automatic') {
        await m.buy(4, 'YES', '500', '786');
        await m.buy(5, 'YES', '1000', '1134');
        await m.sell(4, 'YES', '786', '712');
        await pool.query("UPDATE events SET closes_at=now()-interval '73 hours' WHERE id=$1", [m.id]);
        const workers = await Promise.all([processDueEvents(pool), processDueEvents(pool)]);
        assert.deepEqual(workers.flatMap(w => w.errors), []);
        assert.deepEqual(await m.balances(), [1184, 1000, 1642, 1000, 1212, 1000]);
        await checkLedger(m.id, 538, 3);
      } else if (result === 'cancel') {
        await assert.rejects(m.finish(undefined, m.users[1]), { code: 'NOT_CREATOR' });
        await Promise.all([m.finish(), m.finish()]);
        assert.deepEqual(await m.balances(), [1184, 1000, 1642, 1000]);
        await checkLedger(m.id, 326, 2);
      } else {
        await m.close();
        await assert.rejects(m.finish(result, m.users[1]), { code: 'NOT_CREATOR' });
        await Promise.all([m.finish(result), m.finish(result)]);
        await assert.rejects(m.finish(), { code: 'INVALID_STATE' });
        const yes = result === 'YES';
        assert.deepEqual(await m.balances(), [1184, yes ? 1125 : 0, 1642, yes ? 0 : 1215]);
        await checkLedger(m.id, yes ? -549 : -459, 1);
      }
    });
  }

  await t.test('profit on a closed YES position offsets NO spending in the same event', async () => {
    const m = await market(2);
    await m.buy(0, 'YES', '500', '750');
    await m.buy(1, 'YES', '1000', '1125');
    await m.sell(0, 'YES', '750', '684');
    await m.buy(0, 'NO', '500', '1452');
    await m.finish();
    assert.deepEqual(await m.balances(), [1000, 1000]);
    await checkLedger(m.id, -500, 2);
  });

  await t.test('empty event retires the reserve', async () => {
    const m = await market(1);
    await m.finish();
    await checkLedger(m.id, -500, 0);
  });

  await t.test('underfunded resolution rolls back, then resolve and cancel compete', async () => {
    const m = await market(1);
    await m.buy(0, 'YES', '125', '225');
    await m.close();
    await pool.query('UPDATE event_banks SET balance=224 WHERE event_id=$1', [m.id]);
    await assert.rejects(m.finish('YES'), { code: 'INSUFFICIENT_EVENT_BANK' });
    assert.deepEqual(await m.balances(), [875]);
    await pool.query('UPDATE event_banks SET balance=625 WHERE event_id=$1', [m.id]);
    const [result, cancel] = await Promise.allSettled([m.finish('YES'), m.finish()]);
    assert.notEqual(result.status, cancel.status);
    const won = result.status === 'fulfilled';
    assert.deepEqual(await m.balances(), [won ? 1100 : 1000]);
    await checkLedger(m.id, won ? -400 : -500, 1);
  });
});

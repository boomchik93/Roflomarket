import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { HttpError } from './http-error.js';
import { buyShares, sellProceeds } from './market.js';

export async function listPositions(pool: pg.Pool, userId: string) {
  const { rows } = await pool.query(`
    SELECT event_id AS "eventId", outcome, shares::text AS shares
    FROM positions WHERE user_id=$1 AND shares > 0 ORDER BY event_id, outcome`, [userId]);
  return { items: rows };
}

function positive(value: unknown, field: string) {
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) {
    throw new HttpError(400, 'INVALID_INPUT', field);
  }
  return BigInt(value);
}

function parseOrder(action: string, data: Record<string, unknown>, key: unknown) {
  const preview = action === 'quote';
  const side = preview ? data.side : action.toUpperCase();
  const { outcome } = data;
  if (side !== 'BUY' && side !== 'SELL') throw new HttpError(400, 'INVALID_INPUT', 'side');
  if (outcome !== 'YES' && outcome !== 'NO') throw new HttpError(400, 'INVALID_INPUT', 'outcome');
  if (!preview && (typeof key !== 'string' || !key.trim() || key.length > 200)) {
    throw new HttpError(400, 'INVALID_INPUT', 'Idempotency-Key');
  }
  const input = side === 'BUY' ? 'amount' : 'shares';
  const expected = side === 'BUY' ? 'expectedShares' : 'expectedAmount';
  const fields = ['outcome', input, preview ? 'side' : expected];
  if (Object.keys(data).some(k => !fields.includes(k))) throw new HttpError(400, 'INVALID_INPUT');
  return { side, outcome, quantity: positive(data[input], input),
    confirmed: preview ? null : positive(data[expected], expected) };
}

async function execute(client: pg.PoolClient, userId: string, eventId: string,
  order: ReturnType<typeof parseOrder>, key: unknown) {
  const { side, outcome, quantity, confirmed } = order;
  const buy = side === 'BUY';
  const operation = 'trade:' + eventId;
  const hash = createHash('sha256').update([side, outcome, quantity, confirmed].join(':')).digest('hex');

  // Serialize against closure and other trades before reading positions or replaying.
  const event = await client.query('SELECT id FROM events WHERE id=$1 FOR UPDATE', [eventId]);
  if (!event.rowCount) throw new HttpError(404, 'EVENT_NOT_FOUND');
  if (confirmed !== null) {
    const [saved] = (await client.query(`
      SELECT request_hash,response FROM idempotency_keys
      WHERE user_id=$1 AND operation=$2 AND key=$3`, [userId, operation, key])).rows;
    if (saved) {
      if (saved.request_hash !== hash) throw new HttpError(409, 'KEY_REUSED');
      return saved.response;
    }
  }

  // One wallet can be used in different markets. Check time after all lock waits.
  const [account] = (await client.query('SELECT balance FROM accounts WHERE user_id=$1 FOR UPDATE', [userId])).rows;
  const [bank] = (await client.query('SELECT balance FROM event_banks WHERE event_id=$1 FOR UPDATE', [eventId])).rows;
  const [totals] = (await client.query(`
    SELECT sum(shares) FILTER (WHERE outcome=$2) AS selected,
           sum(shares) FILTER (WHERE outcome<>$2) AS opposite,
           sum(shares) FILTER (WHERE outcome=$2 AND user_id=$3) AS owned
    FROM positions WHERE event_id=$1`, [eventId, outcome, userId])).rows;
  const open = await client.query(`
    SELECT 1 FROM events WHERE id=$1 AND status='OPEN' AND closes_at > clock_timestamp()`, [eventId]);
  if (!open.rowCount) throw new HttpError(409, 'INVALID_STATE');

  const balance = BigInt(account.balance), owned = BigInt(totals.owned ?? 0);
  if (buy && quantity > balance) throw new HttpError(409, 'INSUFFICIENT_FUNDS');
  if (!buy && quantity > owned) throw new HttpError(409, 'INSUFFICIENT_SHARES');
  const u = BigInt(bank.balance) - BigInt(totals.selected ?? 0);
  const v = BigInt(bank.balance) - BigInt(totals.opposite ?? 0);
  if (u <= 0n || v <= 0n || u * v < 250000n) throw new Error('Invalid event reserves');

  const amount = buy ? quantity : sellProceeds(u, v, quantity);
  const shares = buy ? buyShares(u, v, quantity) : quantity;
  const quote = {
    eventId, side, outcome, amount: String(amount), shares: String(shares),
    unitPrice: { numerator: String(v), denominator: String(u + v) },
    ...(buy ? {
      multiplier: { numerator: String(shares), denominator: String(amount) },
      payout: String(shares), profit: String(shares - amount), zeroProfit: shares === amount,
    } : { zeroProceeds: amount === 0n }),
  };
  if (confirmed === null) return quote;
  if (!amount) throw new HttpError(409, 'ZERO_PROCEEDS', undefined, quote);
  if (confirmed !== (buy ? shares : amount)) throw new HttpError(409, 'QUOTE_CHANGED', undefined, quote);

  const id = randomUUID();
  const delta = buy ? amount : -amount;
  const position = owned + (buy ? shares : -shares);
  const response = { ...quote, id, balance: String(balance - delta), position: String(position) };
  await client.query('UPDATE accounts SET balance=balance-$2 WHERE user_id=$1', [userId, delta]);
  await client.query('UPDATE event_banks SET balance=balance+$2 WHERE event_id=$1', [eventId, delta]);
  await client.query(`
    INSERT INTO positions (event_id,user_id,outcome,shares) VALUES ($1,$2,$3,$4)
    ON CONFLICT (event_id,user_id,outcome) DO UPDATE SET shares=excluded.shares`,
  [eventId, userId, outcome, position]);
  await client.query('INSERT INTO account_entries (id,user_id,kind,amount) VALUES ($1,$2,$3,$4)',
    [id, userId, side, -delta]);
  await client.query('INSERT INTO event_entries (id,event_id,kind,amount) VALUES ($1,$2,$3,$4)',
    [id, eventId, side, delta]);
  await client.query(`
    INSERT INTO trades (id,event_id,user_id,side,outcome,amount,shares) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
  [id, eventId, userId, side, outcome, amount, shares]);
  await client.query(`
    INSERT INTO idempotency_keys (user_id,operation,key,request_hash,response) VALUES ($1,$2,$3,$4,$5)`,
  [userId, operation, key, hash, response]);
  return response;
}

export async function trade(pool: pg.Pool, userId: string, eventId: string, action: string,
  data: Record<string, unknown>, key: unknown) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(eventId)) {
    throw new HttpError(400, 'INVALID_INPUT', 'eventId');
  }
  const order = parseOrder(action, data, key);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await execute(client, userId, eventId, order, key);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

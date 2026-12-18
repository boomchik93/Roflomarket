import type { Settlement } from './lifecycle.js';
import { HttpError } from './http-error.js';

// Lifecycle holds the event lock until both the ledger and final status commit.
export const settleEvent: Settlement = async (client, eventId, action) => {
  const bank = await client.query('SELECT balance FROM event_banks WHERE event_id=$1 FOR UPDATE', [eventId]);
  if (!bank.rowCount) throw new HttpError(503, 'MISSING_EVENT_BANK');

  const resolve = action.kind === 'resolve';
  // A refund includes sales of fully closed positions and nets YES and NO together.
  const due = resolve
    ? 'SELECT user_id, shares AS amount FROM positions WHERE event_id=$1 AND outcome=$3 AND shares>0'
    : `SELECT user_id, sum(CASE WHEN side='BUY' THEN amount ELSE -amount END) AS amount
       FROM trades WHERE event_id=$1 GROUP BY user_id`;

  // Lock accounts in the same order across events. Each credit and debit share an ID.
  const { rows } = await client.query(`
    WITH due AS (${due}),
    locked AS MATERIALIZED (
      SELECT a.user_id, d.amount::bigint AS amount
      FROM accounts a JOIN due d USING (user_id)
      WHERE d.amount>0 ORDER BY a.user_id FOR UPDATE OF a
    ), credited AS (
      UPDATE accounts a SET balance=a.balance+l.amount
      FROM locked l WHERE a.user_id=l.user_id RETURNING a.user_id, l.amount
    ), entries AS (
      INSERT INTO account_entries (id,user_id,kind,amount,created_at)
      SELECT gen_random_uuid(),user_id,$2,amount,clock_timestamp() FROM credited
      RETURNING id,kind,amount
    ), debits AS (
      INSERT INTO event_entries (id,event_id,kind,amount)
      SELECT id,$1,kind,-amount FROM entries RETURNING amount
    )
    SELECT COALESCE(-sum(amount),0) AS total FROM debits`,
  resolve ? [eventId, 'PAYOUT', action.outcome] : [eventId, 'REFUND']);

  const remainder = BigInt(bank.rows[0].balance) - BigInt(rows[0].total);
  if (resolve && remainder < 0n) throw new HttpError(503, 'INSUFFICIENT_EVENT_BANK');
  if (remainder !== 0n) {
    await client.query('INSERT INTO event_entries (id,event_id,kind,amount) VALUES (gen_random_uuid(),$1,$2,$3)',
      [eventId, remainder < 0n ? 'SERVICE_TOP_UP' : 'WITHDRAWAL', -remainder]);
  }
  await client.query('UPDATE event_banks SET balance=0 WHERE event_id=$1', [eventId]);
  await client.query('DELETE FROM positions WHERE event_id=$1', [eventId]);
};

import { createHash } from 'node:crypto';
import type pg from 'pg';
import { HttpError } from './http-error.js';

type Action = 'close' | 'resolve' | 'cancel';
type Outcome = 'YES' | 'NO';
type FinancialAction = { kind: 'resolve'; outcome: Outcome } | { kind: 'cancel'; automatic: boolean };
export type Settlement = (client: pg.PoolClient, eventId: string, action: FinancialAction) => Promise<void>;
const unavailable: Settlement = async () => { throw new HttpError(503, 'SETTLEMENT_UNAVAILABLE'); };
const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const hours72 = 72 * 60 * 60 * 1000;

export function deadlineExpired(closedAt: Date, now: Date) {
  return now.getTime() > closedAt.getTime() + hours72;
}

function publicEvent(row: pg.QueryResultRow) {
  const closedAt = row.closed_at ? new Date(row.closed_at) : null;
  return {
    id: row.id, creatorId: row.creator_id, question: row.question,
    resolutionCriteria: row.resolution_criteria, closesAt: new Date(row.closes_at).toISOString(),
    closedAt: closedAt?.toISOString() ?? null,
    resultDeadline: closedAt ? new Date(closedAt.getTime() + hours72).toISOString() : null,
    options: ['YES', 'NO'], status: row.status, outcome: row.outcome,
  };
}
async function lockEvent(client: pg.PoolClient, eventId: string) {
  const result = await client.query('SELECT * FROM events WHERE id=$1 FOR UPDATE', [eventId]);
  if (!result.rowCount) throw new HttpError(404, 'EVENT_NOT_FOUND');
  return result.rows[0];
}
async function effectiveClose(client: pg.PoolClient, event: pg.QueryResultRow, now: Date) {
  if (event.status === 'OPEN' && now.getTime() >= new Date(event.closes_at).getTime()) {
    return (await client.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=closes_at WHERE id=$1 RETURNING *", [event.id])).rows[0];
  }
  return event;
}
export async function transition(pool: pg.Pool, userId: string, eventId: string, action: Action,
  data: Record<string, unknown>, key: unknown, settlement: Settlement = unavailable) {
  if (!idPattern.test(eventId)) throw new HttpError(400, 'INVALID_INPUT', 'eventId');
  if (typeof key !== 'string' || !key.trim() || key.length > 200) throw new HttpError(400, 'INVALID_INPUT', 'Idempotency-Key');
  if (action === 'resolve') {
    if (Object.keys(data).some(k => k !== 'outcome') || (data.outcome !== 'YES' && data.outcome !== 'NO')) throw new HttpError(400, 'INVALID_INPUT', 'outcome');
  } else if (Object.keys(data).length) throw new HttpError(400, 'INVALID_INPUT');
  const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const operation = action + ':' + eventId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let event = await lockEvent(client, eventId);
    if (event.creator_id !== userId) throw new HttpError(403, 'NOT_CREATOR');
    const saved = await client.query('SELECT request_hash,response FROM idempotency_keys WHERE user_id=$1 AND operation=$2 AND key=$3', [userId, operation, key]);
    if (saved.rowCount) {
      if (saved.rows[0].request_hash !== hash) throw new HttpError(409, 'KEY_REUSED');
      await client.query('COMMIT');
      return saved.rows[0].response;
    }
    const now = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
    event = await effectiveClose(client, event, now);
    if (action === 'close') {
      if (event.status !== 'OPEN') throw new HttpError(409, 'INVALID_STATE');
      event = (await client.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=$2 WHERE id=$1 RETURNING *", [eventId, now])).rows[0];
    } else if (action === 'resolve') {
      if (event.status !== 'AWAITING_OUTCOME' || deadlineExpired(new Date(event.closed_at), now)) throw new HttpError(409, 'INVALID_STATE');
      await settlement(client, eventId, { kind: 'resolve', outcome: data.outcome as Outcome });
      event = (await client.query("UPDATE events SET status='RESOLVED',outcome=$2 WHERE id=$1 RETURNING *", [eventId, data.outcome])).rows[0];
    } else {
      if (!['OPEN', 'AWAITING_OUTCOME'].includes(event.status)) throw new HttpError(409, 'INVALID_STATE');
      await settlement(client, eventId, { kind: 'cancel', automatic: false });
      event = (await client.query("UPDATE events SET status='CANCELLED',outcome=NULL WHERE id=$1 RETURNING *", [eventId])).rows[0];
    }
    const response = publicEvent(event);
    await client.query('INSERT INTO idempotency_keys (user_id,operation,key,request_hash,response) VALUES ($1,$2,$3,$4,$5)', [userId, operation, key, hash, response]);
    await client.query('COMMIT');
    return response;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

// Each transition has its own transaction so an unavailable settlement cannot block other events.
export async function processDueEvents(pool: pg.Pool, settlement: Settlement = unavailable) {
  const candidates = await pool.query(`
    SELECT id FROM events
    WHERE (status='OPEN' AND closes_at <= clock_timestamp())
       OR (status='AWAITING_OUTCOME' AND closed_at + interval '72 hours' < clock_timestamp()
           AND (cancellation_retry_at IS NULL OR cancellation_retry_at <= clock_timestamp()))
    ORDER BY CASE WHEN status='OPEN' THEN closes_at
                  ELSE COALESCE(cancellation_retry_at, closed_at + interval '72 hours') END, id
    LIMIT 100`);
  const errors: string[] = [];
  for (const { id } of candidates.rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let event = await lockEvent(client, id);
      const now = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
      event = await effectiveClose(client, event, now);
      await client.query('COMMIT');
      if (event.status === 'AWAITING_OUTCOME' && deadlineExpired(new Date(event.closed_at), now)) {
        await client.query('BEGIN');
        event = await lockEvent(client, id);
        const later = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
        if (event.status === 'AWAITING_OUTCOME' && deadlineExpired(new Date(event.closed_at), later)) {
          await settlement(client, id, { kind: 'cancel', automatic: true });
          await client.query("UPDATE events SET status='CANCELLED',outcome=NULL WHERE id=$1", [id]);
        }
        await client.query('COMMIT');
      }
    } catch (error) {
      await client.query('ROLLBACK');
      errors.push(error instanceof Error ? error.message : 'unknown error');
      // Move failed overdue cancellations behind waiting events; retain state and funds.
      await client.query(`UPDATE events SET cancellation_retry_at=clock_timestamp()+interval '1 minute'
        WHERE id=$1 AND status='AWAITING_OUTCOME' AND closed_at + interval '72 hours' < clock_timestamp()`, [id]);
    } finally { client.release(); }
  }
  return { processed: candidates.rowCount ?? 0, errors };
}

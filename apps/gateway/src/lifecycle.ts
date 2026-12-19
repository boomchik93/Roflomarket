import { createHash } from 'node:crypto';
import { settleEvent } from './settlement.js';
import type pg from 'pg';
import { HttpError } from './http-error.js';

type Action = 'close' | 'resolve' | 'cancel';
type Outcome = 'YES' | 'NO';
type FinancialAction = { kind: 'resolve'; outcome: Outcome } | { kind: 'cancel'; automatic: boolean };
export type Settlement = (client: pg.PoolClient, eventId: string, action: FinancialAction) => Promise<void>;

const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const hours72 = 72 * 60 * 60 * 1000;

export function deadlineExpired(closedAt: Date, now: Date) {
  return now.getTime() > closedAt.getTime() + hours72;
}

export function publicEvent(row: pg.QueryResultRow) {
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
async function notifyAuthor(client: pg.PoolClient, event: pg.QueryResultRow) {
  await client.query('INSERT INTO event_notifications (event_id,user_id) VALUES ($1,$2) ON CONFLICT (event_id) DO NOTHING', [event.id, event.creator_id]);
}
export async function listPendingResults(pool: pg.Pool, userId: string) {
  const { rows } = await pool.query(`
    SELECT e.* FROM event_notifications n JOIN events e ON e.id=n.event_id
    WHERE n.user_id=$1 AND e.status='AWAITING_OUTCOME'
      AND e.closed_at + interval '72 hours' >= clock_timestamp()
    ORDER BY n.created_at DESC, n.event_id DESC`, [userId]);
  return { userId, items: rows.map(publicEvent) };
}
async function effectiveClose(client: pg.PoolClient, event: pg.QueryResultRow, now: Date) {
  if (event.status === 'OPEN' && now.getTime() >= new Date(event.closes_at).getTime()) {
    const closed = (await client.query("UPDATE events SET status='AWAITING_OUTCOME', closed_at=closes_at WHERE id=$1 RETURNING *", [event.id])).rows[0];
    await notifyAuthor(client, closed);
    return closed;
  }
  return event;
}
export async function transition(pool: pg.Pool, userId: string, eventId: string, action: Action,
  data: Record<string, unknown>, key: unknown, settlement: Settlement = settleEvent) {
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
      await notifyAuthor(client, event);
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

// Each worker claims events under a row lock; failures are deferred and do not block the batch.
export async function processDueEvents(pool: pg.Pool, settlement: Settlement = settleEvent,
  onStatusChanged?: (id: string) => void) {
  const errors: string[] = [];
  const attempted: string[] = [];
  for (let i = 0; i < 100; i++) {
    const client = await pool.connect();
    let id: string | undefined;
    let changed = false;
    try {
      await client.query('BEGIN');
      const candidates = await client.query(`
        SELECT * FROM events
        WHERE ((status='OPEN' AND closes_at <= clock_timestamp())
          OR (status='AWAITING_OUTCOME' AND closed_at + interval '72 hours' < clock_timestamp()))
          AND (cancellation_retry_at IS NULL OR cancellation_retry_at <= clock_timestamp())
          AND NOT (id = ANY($1::uuid[]))
        ORDER BY CASE WHEN status='OPEN' THEN COALESCE(cancellation_retry_at, closes_at)
                      ELSE COALESCE(cancellation_retry_at, closed_at + interval '72 hours') END, id
        LIMIT 1 FOR UPDATE SKIP LOCKED`, [attempted]);
      if (!candidates.rowCount) { await client.query('COMMIT'); break; }
      let event = candidates.rows[0];
      id = event.id as string;
      attempted.push(id);
      const now = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
      event = await effectiveClose(client, event, now);
      changed = event.status !== candidates.rows[0].status;
      if (event.status === 'AWAITING_OUTCOME' && deadlineExpired(new Date(event.closed_at), now)) {
        await client.query('SAVEPOINT settlement');
        try {
          await settlement(client, id, { kind: 'cancel', automatic: true });
          await client.query("UPDATE events SET status='CANCELLED',outcome=NULL WHERE id=$1", [id]);
          changed = true;
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT settlement');
          await client.query("UPDATE events SET cancellation_retry_at=clock_timestamp()+interval '1 minute' WHERE id=$1", [id]);
          errors.push(error instanceof Error ? error.message : 'unknown error');
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      errors.push(error instanceof Error ? error.message : 'unknown error');
      if (id) await client.query(`UPDATE events SET cancellation_retry_at=clock_timestamp()+interval '1 minute'
        WHERE id=$1 AND ((status='OPEN' AND closes_at <= clock_timestamp())
          OR (status='AWAITING_OUTCOME' AND closed_at + interval '72 hours' < clock_timestamp()))`, [id]);
      continue;
    } finally { client.release(); }
    if (changed) onStatusChanged?.(id);
  }
  return { processed: attempted.length, errors };
}

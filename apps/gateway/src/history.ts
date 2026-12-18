import type pg from 'pg';
import { HttpError } from './http-error.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function parseCursor(value: string) {
  try {
    if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const raw = Buffer.from(value, 'base64url');
    if (raw.toString('base64url') !== value) throw new Error();
    const decoded: unknown = JSON.parse(raw.toString('utf8'));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error();
    const { time, id } = decoded as Record<string, unknown>;
    if (typeof time !== 'string' || !timestamp.test(time) || typeof id !== 'string' || !uuid.test(id)) throw new Error();
    const date = new Date(time);
    if (time.startsWith('0000-') || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 19) !== time.slice(0, 19)) throw new Error();
    return { time, id };
  } catch {
    throw new HttpError(400, 'INVALID_INPUT', 'cursor');
  }
}

export async function listHistory(pool: pg.Pool, userId: string, search: URLSearchParams) {
  if ([...search.keys()].some(key => key !== 'limit' && key !== 'cursor') ||
      search.getAll('limit').length > 1 || search.getAll('cursor').length > 1) {
    throw new HttpError(400, 'INVALID_INPUT');
  }
  const rawLimit = search.get('limit');
  if (rawLimit !== null && !/^(?:[1-9]|[1-4][0-9]|50)$/.test(rawLimit)) {
    throw new HttpError(400, 'INVALID_INPUT', 'limit');
  }
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  const rawCursor = search.get('cursor');
  const cursor = rawCursor === null ? null : parseCursor(rawCursor);
  const { rows } = await pool.query(`
    SELECT a.id, a.kind, a.amount::text AS amount,
           to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
           e.id AS "eventId", e.question,
           CASE WHEN a.kind='PAYOUT' THEN e.outcome ELSE t.outcome END AS outcome,
           t.shares::text AS shares
    FROM account_entries a
    LEFT JOIN trades t ON t.id = a.id AND t.user_id = a.user_id
    LEFT JOIN event_entries s ON s.id = a.id AND s.kind = a.kind AND a.kind IN ('PAYOUT','REFUND')
    LEFT JOIN events e ON e.id = COALESCE(t.event_id, s.event_id)
    WHERE a.user_id = $1 AND ($2::timestamptz IS NULL OR (a.created_at, a.id) < ($2::timestamptz, $3::uuid))
    ORDER BY a.created_at DESC, a.id DESC LIMIT $4`,
  [userId, cursor?.time ?? null, cursor?.id ?? null, limit + 1]);
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const nextCursor = rows.length > limit && last
    ? Buffer.from(JSON.stringify({ time: last.createdAt, id: last.id })).toString('base64url') : null;
  return { ownerId: userId, items, nextCursor };
}

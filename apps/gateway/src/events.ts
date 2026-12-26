import type pg from 'pg';
import { publicEvent } from './lifecycle.js';
import { HttpError } from './http-error.js';

function describe(row: pg.QueryResultRow) {
  // A read must not wait for the background worker to observe the deadline.
  const expired = row.status === 'OPEN' && row.expired;
  const event = { ...publicEvent(expired
    ? { ...row, status: 'AWAITING_OUTCOME', closed_at: row.closes_at } : row), creatorLogin: row.creator_login };
  if (event.status !== 'OPEN') return { ...event, quotes: null };
  if (row.balance == null) throw new HttpError(503, 'MISSING_EVENT_BANK');
  const yes = BigInt(row.balance) - BigInt(row.yes);
  const no = BigInt(row.balance) - BigInt(row.no);
  if (yes <= 0n || no <= 0n || yes * no < 250000n) throw new Error('Invalid event reserves');
  const quote = (opposite: bigint) => ({
    unitPrice: { numerator: String(opposite), denominator: String(yes + no) },
    multiplier: { numerator: String(yes + no), denominator: String(opposite) },
  });
  return { ...event, quotes: { YES: quote(no), NO: quote(yes) } };
}

// One snapshot for the event, bank and outstanding positions. Aggregate only the requested page.
const query = `
  SELECT e.*, u.login AS creator_login, b.balance, e.closes_at <= statement_timestamp() AS expired,
    coalesce(p.yes,0) AS yes, coalesce(p.no,0) AS no
  FROM page e JOIN users u ON u.id=e.creator_id LEFT JOIN event_banks b ON b.event_id=e.id
  LEFT JOIN LATERAL (
    SELECT sum(shares) FILTER (WHERE outcome='YES') AS yes,
           sum(shares) FILTER (WHERE outcome='NO') AS no
    FROM positions WHERE event_id=e.id
  ) p ON true`;

export async function getEvent(pool: pg.Pool, id: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
    throw new HttpError(400, 'INVALID_INPUT', 'eventId');
  const { rows } = await pool.query('WITH page AS (SELECT * FROM events WHERE id=$1)' + query, [id]);
  if (!rows.length) throw new HttpError(404, 'EVENT_NOT_FOUND');
  return describe(rows[0]);
}

export async function listEvents(pool: pg.Pool, params: URLSearchParams) {
  const page = params.get('page') ?? '1';
  const filter = params.get('filter') ?? 'all';
  const sort = params.get('sort') ?? 'soon';
  const q = params.get('q')?.trim() ?? '';
  if (!/^[1-9]\d{0,6}$/.test(page)) throw new HttpError(400, 'INVALID_INPUT', 'page');
  if (!['all','open','finished'].includes(filter)) throw new HttpError(400, 'INVALID_INPUT', 'filter');
  if (!['soon','late'].includes(sort)) throw new HttpError(400, 'INVALID_INPUT', 'sort');
  if (q.length > 200) throw new HttpError(400, 'INVALID_INPUT', 'q');
  const order = "CASE WHEN status='OPEN' AND closes_at>statement_timestamp() THEN 0 ELSE 1 END, closes_at "
    + (sort === 'soon' ? 'ASC' : 'DESC') + ', id';
  const size = 12;
  const { rows } = await pool.query(`
    WITH page AS (
      SELECT * FROM events
      WHERE strpos(lower(question),lower($1))>0 AND
        ($2='all' OR ($2='open' AND status='OPEN' AND closes_at>statement_timestamp())
          OR ($2='finished' AND status IN ('RESOLVED','CANCELLED')))
      ORDER BY ${order} LIMIT $3 OFFSET $4
    ) ${query} ORDER BY ${order}`, [q, filter, size + 1, (Number(page)-1)*size]);
  return { items: rows.slice(0, size).map(describe), hasMore: rows.length > size };
}

// Reconstruct each post-trade quote from the immutable trade ledger. Running totals
// are calculated before limiting the result so older trades still affect reserves.
export async function getQuoteHistory(pool: pg.Pool, id: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id))
    throw new HttpError(400, 'INVALID_INPUT', 'eventId');
  const { rows } = await pool.query(`
    SELECT * FROM (
      SELECT created_at AS at,
        500 + sum(CASE WHEN side='BUY' THEN amount ELSE -amount END)
          OVER (ORDER BY created_at, id) AS bank,
        sum(CASE WHEN outcome='YES' THEN CASE WHEN side='BUY' THEN shares ELSE -shares END ELSE 0 END)
          OVER (ORDER BY created_at, id) AS yes,
        sum(CASE WHEN outcome='NO' THEN CASE WHEN side='BUY' THEN shares ELSE -shares END ELSE 0 END)
          OVER (ORDER BY created_at, id) AS no,
        id
      FROM trades WHERE event_id=$1
    ) snapshots ORDER BY at DESC, id DESC LIMIT 240`, [id]);
  return { items: rows.reverse().map(row => {
    const yes = BigInt(row.bank) - BigInt(row.yes);
    const no = BigInt(row.bank) - BigInt(row.no);
    if (yes <= 0n || no <= 0n || yes * no < 250000n) throw new Error('Invalid historical reserves');
    return { at: new Date(row.at).getTime(), YES: Number(yes + no) / Number(no), NO: Number(yes + no) / Number(yes) };
  }) };
}

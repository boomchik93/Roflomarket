import { getEvent, getQuoteHistory, listEvents } from './events.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt as callbackScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { HttpError } from './http-error.js';
import { trade, listPositions } from './trades.js';
import { attachQuotes, MarketServer } from './quotes.js';
import { listPendingResults, transition, type Settlement } from './lifecycle.js';
import { listHistory } from './history.js';
import { serveWeb } from './web.js';

const scrypt = promisify(callbackScrypt);
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const lifetime = 2 * 24 * 60 * 60;
type Data = Record<string, unknown>;

function invalid(field?: string): never { throw new HttpError(400, 'INVALID_INPUT', field); }
function validateCredentials(data: Data) {
  if (Object.keys(data).some(k => !['login', 'password'].includes(k))) invalid();
  if (typeof data.login !== 'string' || !/^[A-Za-z0-9_]{8,30}$/.test(data.login.trim())) invalid('login');
  if (typeof data.password !== 'string' || [...data.password].length < 8 || [...data.password].length > 60) invalid('password');
  return { login: (data.login as string).trim(), password: data.password as string };
}
async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64) as Buffer;
  return salt + ':' + hash.toString('hex');
}
async function checkPassword(password: string, encoded: string) {
  const [salt, hex] = encoded.split(':');
  const actual = await scrypt(password, salt, 64) as Buffer;
  const expected = Buffer.from(hex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
async function readBody(req: IncomingMessage, allowEmpty = false): Promise<Data> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > 16384) throw new HttpError(413, 'BODY_TOO_LARGE');
    chunks.push(bytes);
  }
  try {
    const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    if (allowEmpty && !body.trim()) return {};
    const data: unknown = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return invalid();
    return data as Data;
  } catch (e) { if (e instanceof HttpError) throw e; return invalid(); }
}
function originAllowed(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const expected = process.env.APP_ORIGIN;
  if (expected) return origin === expected;
  const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'http';
  return origin === `${protocol}://${req.headers.host}`;
}
function cookie(req: IncomingMessage) {
  const value = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('sid='))?.slice(4);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
function setCookie(res: ServerResponse, token: string, age: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure}`);
}
function send(res: ServerResponse, status: number, data?: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data === undefined ? undefined : JSON.stringify(data));
}
function error(res: ServerResponse, e: unknown) {
  if (e instanceof HttpError) return send(res, e.status, {
    error: { code: e.code, field: e.field, message: e.code }, quote: e.quote,
  });
  console.error('Request failed', e instanceof Error ? e.message : 'unknown error');
  return send(res, 503, { error: { code: 'TEMPORARILY_UNAVAILABLE', message: 'Сервис временно недоступен' } });
}
async function getUser(pool: pg.Pool, req: IncomingMessage) {
  const token = cookie(req);
  if (!token) return null;
  const result = await pool.query('SELECT u.id, u.login, a.balance::text AS balance FROM sessions s JOIN users u ON u.id=s.user_id JOIN accounts a ON a.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at > now()', [digest(token)]);
  return result.rows[0] ?? null;
}
function validateEvent(data: Data) {
  if (Object.keys(data).some(k => !['question', 'resolutionCriteria', 'closesAt'].includes(k))) invalid();
  if (typeof data.question !== 'string' || [...data.question.trim()].length < 1 || [...data.question.trim()].length > 500) invalid('question');
  if (typeof data.resolutionCriteria !== 'string' || [...data.resolutionCriteria.trim()].length < 1 || [...data.resolutionCriteria.trim()].length > 500) invalid('resolutionCriteria');
  const raw = data.closesAt;
  if (typeof raw !== 'string') invalid('closesAt');
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(raw as string);
  if (!parts) invalid('closesAt');
  const [, y, mo, d, h, m, s, zone] = parts!;
  const year = Number(y), month = Number(mo), day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1] || Number(h) > 23 || Number(m) > 59 || Number(s) > 59 ||
    (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59))) invalid('closesAt');
  const date = new Date(raw as string);
  if (Number.isNaN(date.getTime())) invalid('closesAt');
  return { question: (data.question as string).trim(), resolutionCriteria: (data.resolutionCriteria as string).trim(), closesAt: date.toISOString() };
}
export function createApp(pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }), settlement?: Settlement) {
  const server = new MarketServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      if (req.method === 'GET' && path === '/health') return send(res, 200, { status: 'ok' });
      if (process.env.WEB_DIST_DIR && await serveWeb(req, res, path, process.env.WEB_DIST_DIR)) return;
      if (['POST', 'PUT'].includes(req.method ?? '') && !originAllowed(req)) throw new HttpError(403, 'ORIGIN_FORBIDDEN');
      if (req.method === 'GET' && path === '/api/auth/session') return send(res, 200, { user: await getUser(pool, req) });
      if (req.method === 'POST' && path === '/api/auth/logout') {
        const token = cookie(req);
        if (token) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [digest(token)]);
        setCookie(res, '', 0); return send(res, 204);
      }
      if (req.method === 'POST' && path === '/api/auth/register') {
        if (await getUser(pool, req)) throw new HttpError(409, 'ALREADY_AUTHENTICATED');
        const { login, password } = validateCredentials(await readBody(req));
        const passwordHash = await hashPassword(password), id = randomUUID(), token = randomBytes(32).toString('hex');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('INSERT INTO users (id,login,login_key,password_hash) VALUES ($1,$2,$3,$4)', [id, login, login.toLowerCase(), passwordHash]);
          await client.query('INSERT INTO accounts (user_id,balance) VALUES ($1,1000)', [id]);
          await client.query("INSERT INTO account_entries (id,user_id,kind,amount) VALUES ($1,$2,'initial',1000)", [randomUUID(), id]);
          await client.query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '2 days')", [digest(token), id]);
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK');
          if (e && typeof e === 'object' && 'code' in e && e.code === '23505' && 'constraint' in e && e.constraint === 'users_login_key_key') throw new HttpError(409, 'LOGIN_TAKEN');
          throw e;
        } finally { client.release(); }
        setCookie(res, token, lifetime); return send(res, 201, { user: { id, login, balance: '1000' } });
      }
      if (req.method === 'POST' && path === '/api/auth/login') {
        if (await getUser(pool, req)) throw new HttpError(409, 'ALREADY_AUTHENTICATED');
        const { login, password } = validateCredentials(await readBody(req));
        const result = await pool.query('SELECT u.id,u.login,u.password_hash,a.balance::text AS balance FROM users u JOIN accounts a ON a.user_id=u.id WHERE u.login_key=$1', [login.toLowerCase()]);
        const user = result.rows[0];
        const fallback = '00000000000000000000000000000000:' + '00'.repeat(64);
        if (!await checkPassword(password, user?.password_hash ?? fallback) || !user) throw new HttpError(401, 'INVALID_CREDENTIALS');
        const token = randomBytes(32).toString('hex');
        await pool.query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '2 days')", [digest(token), user.id]);
        setCookie(res, token, lifetime); return send(res, 200, { user: { id: user.id, login: user.login, balance: user.balance } });
      }
      if (path === '/api/me/profile' && (req.method === 'GET' || req.method === 'PUT')) {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        if (req.headers['x-expected-user-id'] !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        if (req.method === 'GET') {
          const result = await pool.query('SELECT display_name AS "displayName", bio, email FROM user_profiles WHERE user_id=$1', [user.id]);
          return send(res, 200, { userId: user.id, profile: result.rows[0] ?? { displayName: '', bio: '', email: '' } });
        }
        const data = await readBody(req);
        if (Object.keys(data).some(key => !['displayName', 'bio', 'email'].includes(key))) invalid();
        if (typeof data.displayName !== 'string' || [...data.displayName.trim()].length > 100) invalid('displayName');
        if (typeof data.bio !== 'string' || [...data.bio.trim()].length > 500) invalid('bio');
        if (typeof data.email !== 'string' || data.email.trim().length > 254 ||
            (data.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim()))) invalid('email');
        const values = [user.id, (data.displayName as string).trim(), (data.bio as string).trim(), (data.email as string).trim()];
        const result = await pool.query(`INSERT INTO user_profiles(user_id, display_name, bio, email) VALUES ($1,$2,$3,$4)
          ON CONFLICT (user_id) DO UPDATE SET display_name=EXCLUDED.display_name, bio=EXCLUDED.bio, email=EXCLUDED.email
          RETURNING display_name AS "displayName", bio, email`, values);
        return send(res, 200, { userId: user.id, profile: result.rows[0] });
      }
      if (req.method === 'GET' && path === '/api/me/positions') {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        const expectedUser = req.headers['x-expected-user-id'];
        if (expectedUser !== undefined && expectedUser !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        return send(res, 200, await listPositions(pool, user.id, url.searchParams.get('include') === 'question'));
      }
      if (req.method === 'GET' && path === '/api/me/events') {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        const expectedUser = req.headers['x-expected-user-id'];
        if (expectedUser !== undefined && expectedUser !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        const result = await pool.query('SELECT id, question FROM events WHERE creator_id=$1 ORDER BY closes_at DESC, id', [user.id]);
        return send(res, 200, { items: result.rows });
      }
      if (req.method === 'GET' && path === '/api/me/pending-results') {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        return send(res, 200, await listPendingResults(pool, user.id));
      }

      if (req.method === 'GET' && path === '/api/me/history') {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        return send(res, 200, await listHistory(pool, user.id, url.searchParams));
      }
      if (req.method === 'GET' && path === '/api/events')
        return send(res, 200, await listEvents(pool, url.searchParams));
      const quoteHistory = /^\/api\/events\/([^/]+)\/quote-history$/.exec(path);
      if (req.method === 'GET' && quoteHistory)
        return send(res, 200, await getQuoteHistory(pool, quoteHistory[1]));
      const details = /^\/api\/events\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && details)
        return send(res, 200, await getEvent(pool, details[1]));
      const market = /^\/api\/events\/([^/]+)\/(quote|buy|sell)$/.exec(path);
      if (req.method === 'POST' && market) {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        const expectedUserId = req.headers['x-expected-user-id'];
        if (!expectedUserId) invalid('X-Expected-User-Id');
        if (expectedUserId !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        const id = market[1].toLowerCase();
        const result = await trade(pool, user.id, id, market[2],
          await readBody(req), req.headers['idempotency-key']);
        if (market[2] !== 'quote') notify(id);
        return send(res, 200, result);
      }
      const lifecycle = /^\/api\/events\/([^/]+)\/(close|resolve|cancel)$/.exec(path);
      if (req.method === 'POST' && lifecycle) {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        const expectedUser = req.headers['x-expected-user-id'];
        if (expectedUser !== undefined && expectedUser !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        const action = lifecycle[2] as 'close' | 'resolve' | 'cancel';
        const id = lifecycle[1].toLowerCase();
        const result = await transition(pool, user.id, id, action,
          await readBody(req, action !== 'resolve'), req.headers['idempotency-key'], settlement);
        notifyStatus(id);
        return send(res, 200, result);
      }
      if (req.method === 'POST' && path === '/api/events') {
        const user = await getUser(pool, req);
        if (!user) throw new HttpError(401, 'AUTH_REQUIRED');
        const expectedUser = req.headers['x-expected-user-id'];
        if (expectedUser !== undefined && expectedUser !== user.id) throw new HttpError(409, 'SESSION_CHANGED');
        const key = req.headers['idempotency-key'];
        if (typeof key !== 'string' || !key.trim() || key.length > 200) invalid();
        const event = validateEvent(await readBody(req));
        const requestHash = digest(JSON.stringify(event));
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [user.id + ':create-event:' + key]);
          const previous = await client.query("SELECT request_hash,response FROM idempotency_keys WHERE user_id=$1 AND operation='create-event' AND key=$2", [user.id, key]);
          if (previous.rowCount) {
            if (previous.rows[0].request_hash !== requestHash) throw new HttpError(409, 'KEY_REUSED');
            await client.query('COMMIT'); return send(res, 201, previous.rows[0].response);
          }
          if (new Date(event.closesAt).getTime() <= Date.now()) invalid('closesAt');
          const id = randomUUID();
          const response = { id, creatorId: user.id, ...event, closedAt: null, resultDeadline: null, options: ['YES', 'NO'], status: 'OPEN', outcome: null };
          await client.query('INSERT INTO events (id,creator_id,question,resolution_criteria,closes_at) VALUES ($1,$2,$3,$4,$5)', [id, user.id, event.question, event.resolutionCriteria, event.closesAt]);
          await client.query('INSERT INTO event_banks (event_id,balance) VALUES ($1,500)', [id]);
          await client.query("INSERT INTO event_entries (id,event_id,kind,amount) VALUES ($1,$2,'initial_reserve',500)", [randomUUID(), id]);
          await client.query("INSERT INTO idempotency_keys (user_id,operation,key,request_hash,response) VALUES ($1,'create-event',$2,$3,$4)", [user.id, key, requestHash, response]);
          await client.query('COMMIT'); return send(res, 201, response);
        } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
      }
      return send(res, 404, { error: 'Not found' });
    })().catch(e => error(res, e));
  });
  const notify = attachQuotes(server, originAllowed);
  const notifyStatus = (id: string) => notify('status:' + id);
  return Object.assign(server, { notifyStatus });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';

test('S01 registration, sessions and event creation are atomic and idempotent', { skip: !process.env.DATABASE_URL }, async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const schema = 's01_test_' + randomBytes(8).toString('hex');
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` });
  const server = createApp(pool);
  try {
    await pool.query(await readFile(new URL('../migrations/001_users_events.sql', import.meta.url), 'utf8'));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (path: string, data: unknown, headers: Record<string, string> = {}) => fetch(root + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
    const credentials = { login: 'Sonya2026', password: 'a secure password' };
    const results = await Promise.all([post('/api/auth/register', credentials), post('/api/auth/register', credentials)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    const created = results.find(r => r.status === 201)!;
    const sessionCookie = created.headers.get('set-cookie')!.split(';')[0];
    assert.equal((await created.json()).user.balance, '1000');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM account_entries')).rows[0].n, 1);
    assert.equal((await post('/api/auth/login', { ...credentials, password: 'incorrect' })).status, 401);
    assert.equal((await post('/api/auth/login', { ...credentials, login: 'sonya2026' })).status, 200);
    assert.equal((await fetch(root + '/api/auth/session', { headers: { cookie: sessionCookie } })).status, 200);
    for (const endpoint of ['/api/auth/register', '/api/auth/login']) {
      const response = await post(endpoint, credentials, { cookie: sessionCookie });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error.code, 'ALREADY_AUTHENTICATED');
    }
    const registration = { login: 'testuser2026', password: 'пароль123' };
    const bytes = Buffer.from(JSON.stringify(registration));
    const cut = bytes.indexOf(Buffer.from('п')) + 1;
    const splitStatus = await new Promise<number>((resolve, reject) => {
      const req = request(root + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode!));
      });
      req.on('error', reject);
      req.write(bytes.subarray(0, cut));
      setTimeout(() => req.end(bytes.subarray(cut)), 25);
    });
    assert.equal(splitStatus, 201);
    assert.equal((await post('/api/auth/login', registration)).status, 200);
    const event = { question: 'Будет ли снег?', resolutionCriteria: 'По данным метеостанции', closesAt: '2099-01-01T00:00:00Z' };
    assert.equal((await post('/api/events', event, { 'idempotency-key': 'guest' })).status, 401);
    const wrongUser = await post('/api/events', event, { cookie: sessionCookie, 'idempotency-key': 'wrong-user', 'x-expected-user-id': 'another-user' });
    assert.equal(wrongUser.status, 409);
    assert.equal((await wrongUser.json()).error.code, 'SESSION_CHANGED');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM events')).rows[0].n, 0);
    const headers = { cookie: sessionCookie, 'idempotency-key': 'same-key' };
    const events = await Promise.all([post('/api/events', event, headers), post('/api/events', event, headers)]);
    assert.deepEqual(events.map(r => r.status), [201, 201]);
    assert.equal((await events[0].json()).id, (await events[1].json()).id);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_entries')).rows[0].n, 1);
    assert.equal((await pool.query('SELECT balance::text AS balance FROM event_banks')).rows[0].balance, '500');
    assert.equal((await pool.query("SELECT a.balance::text AS balance FROM accounts a JOIN users u ON u.id=a.user_id WHERE u.login_key='sonya2026'")).rows[0].balance, '1000');
    assert.equal((await post('/api/events', { ...event, question: 'Другой вопрос?' }, headers)).status, 409);
    assert.equal((await post('/api/events', event, { ...headers, origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('/api/events', { ...event, closesAt: '2099-02-30T12:00:00Z' }, { ...headers, 'idempotency-key': 'invalid-date' })).status, 400);
    const tooLong = await post('/api/events', { ...event, resolutionCriteria: '😀'.repeat(501) }, { ...headers, 'idempotency-key': 'long-criteria' });
    assert.equal(tooLong.status, 400);
    assert.equal((await tooLong.json()).error.field, 'resolutionCriteria');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM events')).rows[0].n, 1);
    assert.equal((await fetch(root + '/api/me/events')).status, 401);
    const ownEvents = await fetch(root + '/api/me/events', { headers: { cookie: sessionCookie } });
    const ownItems = (await ownEvents.json()).items;
    assert.equal(ownItems.length, 1);
    assert.equal(ownItems[0].question, event.question);
    assert.equal((await fetch(root + '/api/me/events', { headers: { cookie: sessionCookie, 'x-expected-user-id': 'another-user' } })).status, 409);
    const secondUser = await post('/api/auth/login', registration);
    const secondCookie = secondUser.headers.get('set-cookie')!.split(';')[0];
    assert.deepEqual((await (await fetch(root + '/api/me/events', { headers: { cookie: secondCookie } })).json()).items, []);

    const limit = await post('/api/events', { ...event, resolutionCriteria: ' ' + '😀'.repeat(500) + ' ' }, { ...headers, 'idempotency-key': 'criteria-limit' });
    assert.equal(limit.status, 201);
    assert.equal((await limit.json()).resolutionCriteria, '😀'.repeat(500));
    await pool.query(`CREATE FUNCTION reject_event_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$`);
    await pool.query('CREATE TRIGGER fail_reserve BEFORE INSERT ON event_entries FOR EACH ROW EXECUTE FUNCTION reject_event_entry()');
    assert.equal((await post('/api/events', event, { ...headers, 'idempotency-key': 'rollback-test' })).status, 503);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM events')).rows[0].n, 2);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM idempotency_keys WHERE key='rollback-test'")).rows[0].n, 0);
    await pool.query('DROP TRIGGER fail_reserve ON event_entries');
    assert.equal((await post('/api/events', event, { ...headers, 'idempotency-key': 'rollback-test' })).status, 201);
    await pool.query(`CREATE FUNCTION reject_initial_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected registration failure' USING ERRCODE = '23505', CONSTRAINT = 'other_constraint'; END $$`);
    await pool.query('CREATE TRIGGER fail_initial BEFORE INSERT ON account_entries FOR EACH ROW EXECUTE FUNCTION reject_initial_entry()');
    const failed = await post('/api/auth/register', { login: 'rollback2026', password: 'password123' });
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).error.code, 'TEMPORARILY_UNAVAILABLE');
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM users WHERE login_key='rollback2026'")).rows[0].n, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM accounts a LEFT JOIN users u ON u.id=a.user_id WHERE u.id IS NULL')).rows[0].n, 0);
    await pool.query('DROP TRIGGER fail_initial ON account_entries');
    assert.equal((await post('/api/auth/register', { login: 'rollback2026', password: 'password123' })).status, 201);
    assert.equal((await post('/api/auth/logout', {}, { cookie: sessionCookie })).status, 204);
    assert.equal((await post('/api/events', event, headers)).status, 401);
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});

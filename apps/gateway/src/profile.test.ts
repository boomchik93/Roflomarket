import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from './app.js';

test('profile belongs to the current account and validates updates', { skip: !process.env.DATABASE_URL }, async () => {
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const schema = 'profile_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema });
  const server = createApp(pool);
  try {
    for (const file of ['001_users_events.sql', '004_profile.sql']) await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    async function register(login: string) {
      const response = await fetch(root + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password: 'password123' }) });
      return { cookie: response.headers.get('set-cookie')!.split(';')[0], user: (await response.json()).user };
    }
    const first = await register('profile_user_1'), second = await register('profile_user_2');
    const headers = { cookie: first.cookie, 'content-type': 'application/json', 'x-expected-user-id': first.user.id };
    const read = () => fetch(root + '/api/me/profile', { headers });
    assert.deepEqual((await (await read()).json()).profile, { displayName: '', bio: '', email: '' });
    const data = { displayName: 'Полина', bio: 'Читаю книги', email: 'polina@example.com' };
    assert.equal((await fetch(root + '/api/me/profile', { method: 'PUT', headers, body: JSON.stringify(data) })).status, 200);
    assert.deepEqual((await (await read()).json()).profile, data);
    assert.equal((await fetch(root + '/api/me/profile', { method: 'PUT', headers, body: JSON.stringify({ ...data, email: 'invalid' }) })).status, 400);
    assert.deepEqual((await (await read()).json()).profile, data);
    assert.equal((await fetch(root + '/api/me/profile', { headers: { ...headers, 'x-expected-user-id': second.user.id } })).status, 409);
    const other = await fetch(root + '/api/me/profile', { headers: { cookie: second.cookie, 'x-expected-user-id': second.user.id } });
    assert.deepEqual((await other.json()).profile, { displayName: '', bio: '', email: '' });
    assert.equal((await fetch(root + '/api/me/profile')).status, 401);
  } finally {
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});

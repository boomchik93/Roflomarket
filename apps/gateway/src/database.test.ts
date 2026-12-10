import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

test('PostgreSQL accepts a connection', { skip: !process.env.DATABASE_URL }, async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const result = await client.query('SELECT 1 AS value');
    assert.equal(result.rows[0].value, 1);
  } finally {
    await client.end();
  }
});

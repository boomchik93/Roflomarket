import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const sql = await readFile(new URL('../migrations/001_users_events.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  console.log('S01 migration applied');
} finally {
  await pool.end();
}

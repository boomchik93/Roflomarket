import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

try {
  for (const file of [
    '001_users_events.sql',
    '002_trades.sql',
    '003_event_lifecycle.sql',
    '003_history.sql',
    '004_profile.sql',
  ]) {
    await pool.query(await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8'));
    console.log(file, 'applied');
  }
} finally {
  await pool.end();
}
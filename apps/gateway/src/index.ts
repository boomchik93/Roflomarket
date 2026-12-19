import { createApp } from './app.js';
import { processDueEvents } from './lifecycle.js';
import pg from 'pg';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
if (process.env.NODE_ENV === 'production' && !process.env.APP_ORIGIN) throw new Error('APP_ORIGIN is required in production');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const server = createApp(pool);
let busy = false;
async function runDue() {
  busy = true;
  try {
    const result = await processDueEvents(pool, undefined, server.notifyStatus);
    if (result.errors.length) console.error('Event processing errors:', result.errors.length);
  } catch (error) {
    console.error('Event processing failed', error instanceof Error ? error.message : 'unknown error');
  } finally { busy = false; }
}
let worker = runDue();
const timer = setInterval(() => {
  if (!busy) worker = runDue();
}, 30_000).unref();
server.listen(port, () => console.log(`Gateway listening on http://localhost:${port}`));

function shutdown() {
  if (!server.listening) return;
  clearInterval(timer);
  server.close(async () => {
    await worker;
    await pool.end();
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

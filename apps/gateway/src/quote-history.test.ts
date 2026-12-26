import { test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { getQuoteHistory } from './events.js';

test('quote history reconstructs both outcomes after trades', async () => {
  const pool = { query: async () => ({ rows: [
    { at: new Date('2026-12-20T12:00:00Z'), bank: '625', yes: '225', no: '0' },
  ] }) } as unknown as pg.Pool;
  const result = await getQuoteHistory(pool, '00000000-0000-0000-0000-000000000001');
  assert.deepEqual(result.items, [{ at: Date.parse('2026-12-20T12:00:00Z'), YES: 1025 / 625, NO: 1025 / 400 }]);
  await assert.rejects(getQuoteHistory(pool, 'bad-id'));
});

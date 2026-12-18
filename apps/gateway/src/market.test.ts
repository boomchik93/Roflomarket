import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buyShares, sellProceeds } from './market.js';

test('model examples and rounding against the current product', () => {
  assert.deepEqual([1n, 100n, 125n, 500n, 1000n].map(a => buyShares(500n, 500n, a)),
    [1n, 183n, 225n, 750n, 1333n]);
  assert.equal(sellProceeds(400n, 625n, 225n), 125n);
  assert.equal(sellProceeds(417n, 600n, 183n), 99n);
  assert.equal(sellProceeds(250n, 1000n, 100n), 78n);
  assert.equal(sellProceeds(272n, 922n, 1n), 0n);
  assert.equal(buyShares(922n, 272n, 78n), 283n);
});

test('both directions maximize output without decreasing collateral', () => {
  const values = [1n, 2n, 17n, 500n, 9007199254740993n];
  for (const u of values) for (const v of values) for (const a of values) {
    const q = buyShares(u, v, a);
    const x = u + a - q, y = v + a;
    assert.ok(x * y >= u * v && (x - 1n) * y < u * v);
    const c = sellProceeds(x, y, q);
    assert.ok(c <= a && c < y && (x + q - c) * (y - c) >= x * y);
    assert.ok((x + q - c - 1n) * (y - c - 1n) < x * y);
  }
});

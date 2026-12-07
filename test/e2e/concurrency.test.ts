import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  deposit,
  funds,
  gql,
  money,
  ok,
  transfer,
  withdraw,
} from './client.js';

/** Starts `count` requests at once and waits for all of them. */
function inParallel<T>(count: number, request: () => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: count }, request));
}

test('parallel withdrawals never take more than is available', async () => {
  // Bring account 1001 to exactly 950.00: room for 9 withdrawals of 100.00.
  const { available } = await funds(1001);
  if (available > 0n) {
    ok(await withdraw(1001, money(available)));
  }
  ok(await deposit(1001, '950.00'));
  assert.equal((await funds(1001)).available, 950_00n);

  const results = await inParallel(20, () => withdraw(1001, '100.00'));

  const succeeded = results.filter((r) => r.transaction !== null).length;
  const refused = results.filter((r) => r.code === 'INSUFFICIENT_FUNDS').length;
  assert.equal(succeeded, 9);
  assert.equal(refused, 11);
  assert.deepEqual(await funds(1001), {
    balance: 50_00n,
    available: 50_00n,
  });
});

test('opposite transfers between two accounts all go through', async () => {
  // Enough on both sides even if all transfers one way run first.
  ok(await deposit(801, '20.00'));
  ok(await deposit(901, '20.00'));
  const before = [await funds(801), await funds(901)];

  // 20 transfers 801 -> 901 interleaved with 20 transfers 901 -> 801: if
  // the two directions took the row locks in opposite order, they would
  // deadlock and Postgres would abort some of them.
  const results = await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      i % 2 === 0 ? transfer(801, 901, '1.00') : transfer(901, 801, '1.00'),
    ),
  );

  const failures = results.filter((r) => r.transaction === null);
  assert.deepEqual(
    failures.map((r) => r.code),
    [],
  );
  // 20.00 each way: both accounts end where they started.
  assert.deepEqual([await funds(801), await funds(901)], before);
});

test('parallel retries with one idempotency key move money once', async () => {
  const key = randomUUID();
  const before = await funds(501);

  const results = await inParallel(10, () => deposit(501, '7.00', key));

  const ids = new Set(results.map((r) => ok(r).id));
  assert.equal(ids.size, 1);
  assert.equal((await funds(501)).balance, before.balance + 700n);
});

test('nginx spreads requests over both replicas', async (t) => {
  const upstreams = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const { upstream } = await gql('{ __typename }');
    if (upstream !== null) {
      upstreams.add(upstream);
    }
  }
  if (upstreams.size === 0) {
    t.skip('not behind nginx');
    return;
  }
  assert.ok(upstreams.size >= 2, [...upstreams].join(', '));
});

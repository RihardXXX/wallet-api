import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  dataOf,
  deposit,
  funds,
  gql,
  money,
  ok,
  transfer,
  withdraw,
  type MutationResult,
} from './client.js';

// Only accounts listed in client.ts are changed. A test that takes money out
// deposits it first, so it does not depend on what earlier runs left behind.

test('deposit credits the account and returns the new transaction', async () => {
  const before = await funds(401);
  const transaction = ok(await deposit(401, '12.3'));

  // The seed has ids 1..70; new rows must continue after them.
  assert.ok(transaction.id > 70, `id ${transaction.id}`);
  assert.equal(transaction.accountFromId, null);
  assert.equal(transaction.accountToId, 401);
  assert.equal(transaction.amount, '12.30');
  assert.equal(transaction.status, 'COMPLETED');
  assert.equal(
    new Date(transaction.createdAt).toISOString(),
    transaction.createdAt,
  );

  const after = await funds(401);
  assert.equal(after.balance, before.balance + 1230n);
  assert.equal(after.available, before.available + 1230n);
});

test('withdraw debits the account', async () => {
  ok(await deposit(401, '5.00'));
  const before = await funds(401);
  const transaction = ok(await withdraw(401, '5'));

  assert.equal(transaction.accountFromId, 401);
  assert.equal(transaction.accountToId, null);
  assert.equal(transaction.amount, '5.00');
  assert.equal(transaction.status, 'COMPLETED');
  assert.equal((await funds(401)).balance, before.balance - 500n);
});

/** The newest completed entry of an account, as `transactions` lists it. */
async function newestEntry(owner: string, accountId: number) {
  const { user } = dataOf(
    await gql<{
      user: {
        accounts: {
          id: number;
          transactions: {
            id: number;
            amount: string;
            counterpartyAccountId: number | null;
          }[];
        }[];
      } | null;
    }>(
      `query ($name: String!) {
         user(name: $name) { accounts { id transactions(first: 1) { id amount counterpartyAccountId } } }
       }`,
      { name: owner },
    ),
  );
  return user?.accounts.find(({ id }) => id === accountId)?.transactions[0];
}

test('transfer moves money between accounts and shows up on both sides', async () => {
  ok(await deposit(701, '3.00'));
  const [fromBefore, toBefore] = [await funds(701), await funds(501)];
  const transaction = ok(await transfer(701, 501, '3.00'));

  assert.equal(transaction.accountFromId, 701);
  assert.equal(transaction.accountToId, 501);
  assert.equal(transaction.amount, '3.00');
  assert.equal((await funds(701)).balance, fromBefore.balance - 300n);
  assert.equal((await funds(501)).balance, toBefore.balance + 300n);

  // Each side lists it as its newest entry, with its own sign.
  assert.deepEqual(await newestEntry('Acme Payroll', 701), {
    id: transaction.id,
    amount: '-3.00',
    counterpartyAccountId: 501,
  });
  assert.deepEqual(await newestEntry('Charlotte', 501), {
    id: transaction.id,
    amount: '3.00',
    counterpartyAccountId: 701,
  });
});

test('business rules are reported with their error codes', async () => {
  const cases: [string, () => Promise<MutationResult>, string][] = [
    ['USD to EUR', () => transfer(701, 702, '1.00'), 'CURRENCY_MISMATCH'],
    ['to itself', () => transfer(401, 401, '1.00'), 'SAME_ACCOUNT'],
    ['unknown account', () => deposit(999999, '1.00'), 'ACCOUNT_NOT_FOUND'],
    [
      'unknown receiver',
      () => transfer(401, 999999, '1.00'),
      'ACCOUNT_NOT_FOUND',
    ],
    ['zero', () => deposit(401, '0'), 'INVALID_AMOUNT'],
    ['zero cents', () => withdraw(401, '0.00'), 'INVALID_AMOUNT'],
    ['empty key', () => deposit(401, '1.00', ''), 'INVALID_IDEMPOTENCY_KEY'],
    ['blank key', () => deposit(401, '1.00', '   '), 'INVALID_IDEMPOTENCY_KEY'],
    [
      'long key',
      () => deposit(401, '1.00', 'k'.repeat(256)),
      'INVALID_IDEMPOTENCY_KEY',
    ],
  ];
  for (const [name, request, code] of cases) {
    assert.equal((await request()).code, code, name);
  }
});

test('a malformed amount fails variable coercion with HTTP 400', async () => {
  const before = await funds(401);
  for (const amount of ['1.005', '-1', 'abc', 1.5]) {
    const { status, code } = await deposit(401, amount);
    assert.equal(status, 400, String(amount));
    assert.equal(code, 'BAD_USER_INPUT', String(amount));
  }
  assert.deepEqual(await funds(401), before);
});

test('withdrawing more than is available fails and changes nothing', async () => {
  ok(await deposit(903, '1.00'));
  const before = await funds(903);
  const { code } = await withdraw(903, money(before.available + 1n));

  assert.equal(code, 'INSUFFICIENT_FUNDS');
  assert.deepEqual(await funds(903), before);
});

test('an open hold is not spendable: funds are checked against available', async () => {
  // Alice's 102 has balance 501.23, of which 200.00 is held by transaction 32.
  // Both requests below must be refused, so the seed stays intact.
  const alice102 = async () => {
    const { user } = dataOf(
      await gql<{
        user: {
          accounts: { id: number; balance: string; available: string }[];
        };
      }>('{ user(name: "Alice") { accounts { id balance available } } }'),
    );
    return user.accounts.find(({ id }) => id === 102);
  };
  const before = await alice102();
  assert.deepEqual(before, { id: 102, balance: '501.23', available: '301.23' });

  assert.equal((await withdraw(102, '301.24')).code, 'INSUFFICIENT_FUNDS');
  assert.equal((await transfer(102, 101, '301.24')).code, 'INSUFFICIENT_FUNDS');
  assert.deepEqual(await alice102(), before);
});

test('a retry with the same idempotency key replays the original', async () => {
  const key = randomUUID();
  const before = await funds(401);
  const first = ok(await deposit(401, '2.00', key));
  const retry = ok(await deposit(401, '2.00', key));

  assert.deepEqual(retry, first);
  assert.equal((await funds(401)).balance, before.balance + 200n);
});

test('the same idempotency key for another operation is refused', async () => {
  const key = randomUUID();
  ok(await deposit(401, '2.00', key));
  const before = await funds(401);

  for (const request of [
    () => deposit(401, '3.00', key), // another amount
    () => deposit(501, '2.00', key), // another account
    () => withdraw(401, '2.00', key), // another kind of operation
  ]) {
    assert.equal((await request()).code, 'IDEMPOTENCY_KEY_REUSED');
  }
  assert.deepEqual(await funds(401), before);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cents, dataOf, errorCode, gql } from './client.js';

// Alice, Bob and Charlie are never changed by the tests, so their numbers
// always match the seed.

type AccountRow = [
  id: number,
  currency: string,
  balance: string,
  available: string,
];
type StatsRow = [
  month: string,
  currency: string,
  income: string,
  expense: string,
  count: number,
];

const SEED: Record<
  string,
  { id: number; accounts: AccountRow[]; monthlyStats: StatsRow[] }
> = {
  Alice: {
    id: 1,
    accounts: [
      [101, 'USD', '5723.68', '5423.68'],
      [102, 'USD', '501.23', '301.23'],
      [103, 'EUR', '972.62', '972.62'],
      [104, 'GBP', '0.00', '0.00'],
    ],
    monthlyStats: [
      ['2025-12', 'USD', '2500.10', '0.00', 1],
      ['2026-01', 'USD', '2500.40', '215.66', 7],
      ['2026-02', 'EUR', '1012.00', '59.97', 4],
      ['2026-02', 'USD', '76.78', '1062.34', 10],
      ['2026-03', 'EUR', '0.70', '-19.89', 3],
      ['2026-03', 'USD', '2500.10', '64.50', 2],
      ['2026-12', 'USD', '0.00', '9.97', 1],
    ],
  },
  Bob: {
    id: 2,
    accounts: [
      [201, 'USD', '620.57', '560.57'],
      [202, 'EUR', '309.40', '309.40'],
      [203, 'EUR', '150.00', '116.67'],
    ],
    monthlyStats: [
      ['2026-01', 'USD', '1800.00', '250.00', 2],
      ['2026-02', 'EUR', '460.00', '0.00', 1],
      ['2026-02', 'USD', '125.00', '575.25', 3],
      ['2026-03', 'EUR', '0.10', '0.70', 2],
      ['2026-03', 'USD', '10.00', '489.18', 6],
      ['2026-04', 'USD', '0.00', '0.00', 2],
    ],
  },
  Charlie: {
    id: 3,
    accounts: [
      [301, 'USD', '1047.23', '1047.23'],
      [302, 'GBP', '0.00', '0.00'],
    ],
    monthlyStats: [
      ['2026-01', 'USD', '1250.00', '77.77', 3],
      ['2026-02', 'USD', '0.00', '245.00', 2],
      ['2026-03', 'USD', '0.00', '-120.00', 1],
    ],
  },
};

/** Every field a test may select; the ones a query does not select are absent. */
interface User {
  id: number;
  name: string;
  accounts: {
    id: number;
    currency: string;
    balance: string;
    available: string;
    transactions: {
      id: number;
      amount: string;
      status: string;
      createdAt: string;
      counterpartyAccountId: number | null;
      parentId: number | null;
    }[];
  }[];
  monthlyStats: {
    month: string;
    currency: string;
    income: string;
    expense: string;
    count: number;
  }[];
}

async function user(name: string, fields: string): Promise<User | null> {
  return dataOf(
    await gql<{ user: User | null }>(
      `query ($name: String!) { user(name: $name) { ${fields} } }`,
      { name },
    ),
  ).user;
}

for (const [name, seed] of Object.entries(SEED)) {
  test(`${name}: balances and monthly stats match the seed`, async () => {
    const found = await user(
      name,
      `id name
       accounts { id currency balance available }
       monthlyStats { month currency income expense count }`,
    );
    assert.ok(found);
    assert.equal(found.id, seed.id);
    assert.equal(found.name, name);
    assert.deepEqual(
      found.accounts.map((a) => [a.id, a.currency, a.balance, a.available]),
      seed.accounts,
    );
    assert.deepEqual(
      found.monthlyStats.map((s) => [
        s.month,
        s.currency,
        s.income,
        s.expense,
        s.count,
      ]),
      seed.monthlyStats,
    );
  });

  test(`${name}: completed transactions add up to each balance`, async () => {
    const found = await user(
      name,
      'accounts { id balance transactions(first: 1000) { amount } }',
    );
    assert.ok(found);
    for (const account of found.accounts) {
      assert.ok(account.transactions.length < 1000, 'list was cut off');
      const sum = account.transactions.reduce(
        (total, t) => total + cents(t.amount),
        0n,
      );
      assert.equal(sum, cents(account.balance), `account ${account.id}`);
    }
  });
}

test('user lookup is exact and case-sensitive', async () => {
  const lower = await user('alice', 'id name accounts { id }');
  assert.deepEqual(lower, { id: 4, name: 'alice', accounts: [{ id: 401 }] });

  assert.equal(await user('Ali', 'id'), null);
});

test('a user without accounts gets empty lists, not null', async () => {
  assert.deepEqual(
    await user('Dave', 'id accounts { id } monthlyStats { month }'),
    {
      id: 6,
      accounts: [],
      monthlyStats: [],
    },
  );
});

test('the query from the task works as written', async () => {
  const response = await gql<{ user: User | null }>(
    `{ user(name: "Alice") { name accounts { currency balance available transactions { amount createdAt } } monthlyStats { month income expense count } } }`,
  );
  assert.equal(response.status, 200);
  const { user: alice } = dataOf(response);
  assert.ok(alice);
  assert.equal(alice.name, 'Alice');
  assert.deepEqual(
    alice.accounts.map((a) => a.currency),
    ['USD', 'USD', 'EUR', 'GBP'],
  );
  assert.equal(alice.monthlyStats.length, 7);
  const transactions = alice.accounts.flatMap((a) => a.transactions);
  assert.ok(transactions.length > 0);
  for (const { amount, createdAt } of transactions) {
    assert.match(amount, /^-?\d+\.\d{2}$/);
    assert.equal(new Date(createdAt).toISOString(), createdAt);
  }
});

test('transactions are newest first, and first takes the newest', async () => {
  const transactionsOf101 = async (first: number) => {
    const alice = await user(
      'Alice',
      `accounts { transactions(statuses: [HELD, COMPLETED, FAILED], first: ${first}) { id createdAt } }`,
    );
    assert.ok(alice);
    return alice.accounts[0].transactions;
  };

  const all = await transactionsOf101(1000);
  assert.ok(all.length > 3);
  for (let i = 1; i < all.length; i++) {
    const [newer, older] = [all[i - 1], all[i]];
    const gap = Date.parse(newer.createdAt) - Date.parse(older.createdAt);
    // Same time: the higher id first.
    assert.ok(gap > 0 || (gap === 0 && newer.id > older.id));
  }

  assert.deepEqual(await transactionsOf101(3), all.slice(0, 3));
});

test('first outside 0..1000 is rejected', async () => {
  for (const first of [-1, 1001]) {
    const response = await gql(
      `{ user(name: "Alice") { accounts { transactions(first: ${first}) { id } } } }`,
    );
    assert.equal(errorCode(response), 'BAD_USER_INPUT', `first: ${first}`);
  }
});

test('statuses filters the list: an open hold is shown as money going out', async () => {
  const bob = await user(
    'Bob',
    'accounts { id transactions(statuses: [HELD]) { id amount status createdAt counterpartyAccountId parentId } }',
  );
  assert.deepEqual(bob?.accounts[0], {
    id: 201,
    transactions: [
      {
        id: 50,
        amount: '-60.00',
        status: 'HELD',
        createdAt: '2026-03-18T10:00:00.000Z',
        counterpartyAccountId: 801,
        parentId: null,
      },
    ],
  });
});

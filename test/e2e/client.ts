import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const WALLET_URL = process.env.WALLET_URL ?? 'http://localhost:3000';

export interface GqlError {
  message: string;
  extensions?: { code?: string };
}

export interface GqlResponse<T> {
  status: number;
  /** Set by nginx to the replica that served the request; null without nginx. */
  upstream: string | null;
  body: { data?: T | null; errors?: GqlError[] };
}

export async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GqlResponse<T>> {
  const response = await fetch(`${WALLET_URL}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  return {
    status: response.status,
    upstream: response.headers.get('x-upstream'),
    body: (await response.json()) as GqlResponse<T>['body'],
  };
}

/** Asserts that the request had no errors and returns its data. */
export function dataOf<T>(response: GqlResponse<T>): T {
  assert.equal(response.body.errors, undefined);
  assert.ok(response.body.data);
  return response.body.data;
}

export function errorCode(response: GqlResponse<unknown>): string | undefined {
  return response.body.errors?.[0]?.extensions?.code;
}

/** "-19.89" -> -1989n. Also asserts the API's money format: exactly two fraction digits. */
export function cents(amount: string): bigint {
  assert.match(amount, /^-?\d+\.\d{2}$/);
  return BigInt(amount.replace('.', ''));
}

/** 1989n -> "19.89", for non-negative amounts the tests send. */
export function money(amountInCents: bigint): string {
  const units = String(amountInCents / 100n);
  return `${units}.${String(amountInCents % 100n).padStart(2, '0')}`;
}

// ---- Mutations -------------------------------------------------------------

export interface Transaction {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: string;
  status: string;
  createdAt: string;
}

export interface MutationResult {
  status: number;
  /** The created (or replayed) transaction; null if the request failed. */
  transaction: Transaction | null;
  /** errors[0].extensions.code if the request failed. */
  code: string | undefined;
}

/** A number is only sent to check that the API refuses it. */
type Amount = string | number;

async function mutate(
  name: 'deposit' | 'withdraw' | 'transfer',
  inputType: string,
  input: Record<string, unknown>,
): Promise<MutationResult> {
  const response = await gql<Record<string, Transaction>>(
    `mutation ($input: ${inputType}!) {
       ${name}(input: $input) { id accountFromId accountToId amount status createdAt }
     }`,
    { input },
  );
  return {
    status: response.status,
    transaction: response.body.data?.[name] ?? null,
    code: errorCode(response),
  };
}

export function deposit(
  accountId: number,
  amount: Amount,
  idempotencyKey: string = randomUUID(),
): Promise<MutationResult> {
  return mutate('deposit', 'DepositInput', {
    accountId,
    amount,
    idempotencyKey,
  });
}

export function withdraw(
  accountId: number,
  amount: Amount,
  idempotencyKey: string = randomUUID(),
): Promise<MutationResult> {
  return mutate('withdraw', 'WithdrawInput', {
    accountId,
    amount,
    idempotencyKey,
  });
}

export function transfer(
  fromAccountId: number,
  toAccountId: number,
  amount: Amount,
  idempotencyKey: string = randomUUID(),
): Promise<MutationResult> {
  return mutate('transfer', 'TransferInput', {
    fromAccountId,
    toAccountId,
    amount,
    idempotencyKey,
  });
}

/** Asserts that the mutation succeeded and returns its transaction. */
export function ok(result: MutationResult): Transaction {
  assert.ok(result.transaction, `mutation failed with ${result.code}`);
  return result.transaction;
}

// ---- Funds -----------------------------------------------------------------

/**
 * The only accounts tests may change, with their owners: the API reaches
 * accounts only through `user(name)`. Alice's, Bob's and Charlie's accounts
 * stay untouched, so read.test.ts can compare them with the seed.
 */
const OWNERS: Record<number, string> = {
  401: 'alice',
  501: 'Charlotte',
  701: 'Acme Payroll',
  702: 'Acme Payroll',
  801: 'Corner Store',
  802: 'Corner Store',
  901: 'FX Desk',
  902: 'FX Desk',
  903: 'FX Desk',
  1001: 'Alice Jr',
};

export interface Funds {
  balance: bigint;
  available: bigint;
}

/** Balance and available of a mutable account, in cents. */
export async function funds(accountId: number): Promise<Funds> {
  const name = OWNERS[accountId];
  assert.ok(name, `account ${accountId} is not one the tests may change`);
  const { user } = dataOf(
    await gql<{
      user: {
        accounts: { id: number; balance: string; available: string }[];
      } | null;
    }>(
      `query ($name: String!) { user(name: $name) { accounts { id balance available } } }`,
      { name },
    ),
  );
  const account = user?.accounts.find(({ id }) => id === accountId);
  assert.ok(account, `account ${accountId} not found`);
  return {
    balance: cents(account.balance),
    available: cents(account.available),
  };
}

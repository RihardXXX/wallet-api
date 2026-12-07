import type { PrismaClient } from '../generated/prisma/client.js';
import type { TransactionStatus } from '../generated/prisma/enums.js';

/** PrismaService or the client of an interactive transaction. */
export type SqlClient = Pick<PrismaClient, '$queryRaw'>;

export interface AccountFunds {
  accountId: number;
  /** Settled money: completed incoming minus completed outgoing. */
  balance: string;
  /** Balance minus outgoing holds that are still open. */
  available: string;
}

export interface AccountTransactionRow {
  accountId: number;
  id: number;
  amount: string;
  status: TransactionStatus;
  createdAt: Date;
  counterpartyAccountId: number | null;
  parentId: number | null;
}

export interface MonthlyStatsRow {
  userId: number;
  month: string;
  currency: string;
  income: string;
  expense: string;
  count: number;
}

// Money columns are NUMERIC(18, 2) and are returned as text with exactly two
// fraction digits (round(x, 2)::text), so they reach the API without ever
// being a JS number. Each query takes a whole batch of ids: DataLoader calls
// them once per GraphQL request, not once per account or user.

/**
 * Balance and available for every account in `accountIds`, in one round trip.
 *
 * - COMPLETED moves money: +amount into account_to, -amount out of account_from.
 * - An outgoing HELD transaction with no child is an open hold: it reserves
 *   money, so it lowers `available` but not `balance`. A child (capture,
 *   partial capture or a FAILED release) closes the hold, and the child
 *   itself decides what was settled.
 * - Incoming holds are not money yet and count nowhere. FAILED counts nowhere.
 */
export async function accountFunds(
  db: SqlClient,
  accountIds: readonly number[],
): Promise<AccountFunds[]> {
  const ids = [...accountIds];
  return db.$queryRaw<AccountFunds[]>`
    WITH movements AS (
      SELECT t.account_to AS account_id, t.amount, true AS settled
        FROM transactions t
       WHERE t.account_to = ANY(${ids}::int[]) AND t.status = 'COMPLETED'
      UNION ALL
      SELECT t.account_from, -t.amount, true
        FROM transactions t
       WHERE t.account_from = ANY(${ids}::int[]) AND t.status = 'COMPLETED'
      UNION ALL
      SELECT t.account_from, -t.amount, false
        FROM transactions t
       WHERE t.account_from = ANY(${ids}::int[]) AND t.status = 'HELD'
         AND NOT EXISTS (SELECT 1 FROM transactions c WHERE c.parent_id = t.id)
    )
    SELECT a.id AS "accountId",
           round(COALESCE(SUM(m.amount) FILTER (WHERE m.settled), 0), 2)::text AS balance,
           round(COALESCE(SUM(m.amount), 0), 2)::text AS available
      FROM unnest(${ids}::int[]) AS a(id)
      LEFT JOIN movements m ON m.account_id = a.id
     GROUP BY a.id`;
}

/**
 * The latest `first` transactions of every account in `accountIds` with one
 * of `statuses`, newest first. A transfer between two of the accounts shows
 * up in both lists, with opposite signs.
 */
export async function accountTransactions(
  db: SqlClient,
  accountIds: readonly number[],
  statuses: readonly TransactionStatus[],
  first: number,
): Promise<AccountTransactionRow[]> {
  const ids = [...accountIds];
  const statusList = [...statuses];
  return db.$queryRaw<AccountTransactionRow[]>`
    WITH legs AS (
      SELECT t.account_to AS account_id, t.id, t.amount, t.status, t.created_at,
             t.account_from AS counterparty, t.parent_id
        FROM transactions t
       WHERE t.account_to = ANY(${ids}::int[])
         AND t.status = ANY(${statusList}::text[]::transaction_status[])
      UNION ALL
      SELECT t.account_from, t.id, -t.amount, t.status, t.created_at,
             t.account_to, t.parent_id
        FROM transactions t
       WHERE t.account_from = ANY(${ids}::int[])
         AND t.status = ANY(${statusList}::text[]::transaction_status[])
    ),
    ranked AS (
      SELECT legs.*,
             row_number() OVER (PARTITION BY account_id ORDER BY created_at DESC, id DESC) AS position
        FROM legs
    )
    SELECT account_id AS "accountId", id, amount::text AS amount, status::text AS status,
           created_at AS "createdAt", counterparty AS "counterpartyAccountId", parent_id AS "parentId"
      FROM ranked
     WHERE position <= ${first}
     ORDER BY account_id, position`;
}

/**
 * Monthly income and expense of every user in `userIds`, one row per
 * (month, currency): amounts in different currencies are never added up.
 *
 * - Only COMPLETED transactions count. Months are cut in UTC.
 * - Transfers between two accounts of the same user are not income or
 *   expense, and are skipped.
 * - A transaction is classified by the root of its parent_id chain. A root
 *   that brought money in makes the chain income, one that took money out
 *   makes it expense. A child in the root's direction adds to that category
 *   (capture of a hold, a chargeback of a refund), a child in the opposite
 *   direction subtracts from it (a refund). Refunds therefore lower expense
 *   in the month they arrive, which can make a month's expense negative.
 */
export async function monthlyStats(
  db: SqlClient,
  userIds: readonly number[],
): Promise<MonthlyStatsRow[]> {
  const ids = [...userIds];
  return db.$queryRaw<MonthlyStatsRow[]>`
    WITH RECURSIVE
    legs AS (
      -- The user's side of each completed transaction: +1 in, -1 out.
      SELECT a.user_id, t.id, t.parent_id, t.amount, t.created_at, a.currency, 1 AS direction
        FROM accounts a
        JOIN transactions t ON t.account_to = a.id
        LEFT JOIN accounts other ON other.id = t.account_from
       WHERE a.user_id = ANY(${ids}::int[]) AND t.status = 'COMPLETED'
         AND other.user_id IS DISTINCT FROM a.user_id
      UNION ALL
      SELECT a.user_id, t.id, t.parent_id, t.amount, t.created_at, a.currency, -1
        FROM accounts a
        JOIN transactions t ON t.account_from = a.id
        LEFT JOIN accounts other ON other.id = t.account_to
       WHERE a.user_id = ANY(${ids}::int[]) AND t.status = 'COMPLETED'
         AND other.user_id IS DISTINCT FROM a.user_id
    ),
    chain AS (
      -- Walk from every leg up its parent_id chain.
      SELECT l.user_id, l.id AS leg_id, l.id AS node_id, l.parent_id
        FROM legs l
      UNION ALL
      SELECT c.user_id, c.leg_id, p.id, p.parent_id
        FROM chain c
        JOIN transactions p ON p.id = c.parent_id
    ) CYCLE node_id SET in_cycle USING path,
    roots AS (
      SELECT c.user_id, c.leg_id, root.account_from, root.account_to
        FROM chain c
        JOIN transactions root ON root.id = c.node_id
       WHERE c.parent_id IS NULL AND NOT c.in_cycle
    ),
    classified AS (
      SELECT l.user_id, l.amount, l.created_at, l.currency, l.direction,
             CASE
               WHEN dst.user_id = l.user_id AND src.user_id IS DISTINCT FROM l.user_id THEN 1
               WHEN src.user_id = l.user_id AND dst.user_id IS DISTINCT FROM l.user_id THEN -1
               ELSE l.direction  -- no usable root: the leg classifies itself
             END AS root_direction
        FROM legs l
        LEFT JOIN roots r ON r.user_id = l.user_id AND r.leg_id = l.id
        LEFT JOIN accounts src ON src.id = r.account_from
        LEFT JOIN accounts dst ON dst.id = r.account_to
    )
    SELECT user_id AS "userId",
           to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
           currency::text AS currency,
           round(COALESCE(SUM(amount * direction * root_direction) FILTER (WHERE root_direction = 1), 0), 2)::text AS income,
           round(COALESCE(SUM(amount * direction * root_direction) FILTER (WHERE root_direction = -1), 0), 2)::text AS expense,
           count(*)::int AS count
      FROM classified
     GROUP BY 1, 2, 3
     ORDER BY 1, 2, 3`;
}

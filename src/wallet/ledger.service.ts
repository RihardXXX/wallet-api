import { Injectable } from '@nestjs/common';
import { toCents } from '../common/money.js';
import { WalletError } from '../common/wallet-error.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Transaction } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { accountFunds } from './ledger.queries.js';
import type {
  DepositInput,
  TransferInput,
  WithdrawInput,
} from './wallet.inputs.js';
import type { LedgerTransaction } from './wallet.models.js';

interface Posting {
  from: number | null;
  to: number | null;
  /** Canonical, two fraction digits (already parsed by the Money scalar). */
  amount: string;
  idempotencyKey: string;
}

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

/** Postgres SQLSTATE for lock_timeout. */
const LOCK_NOT_AVAILABLE = '55P03';

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  deposit(input: DepositInput): Promise<LedgerTransaction> {
    return this.post({
      from: null,
      to: input.accountId,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
  }

  withdraw(input: WithdrawInput): Promise<LedgerTransaction> {
    return this.post({
      from: input.accountId,
      to: null,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
  }

  transfer(input: TransferInput): Promise<LedgerTransaction> {
    if (input.fromAccountId === input.toAccountId) {
      throw new WalletError(
        'SAME_ACCOUNT',
        'Cannot transfer from an account to itself',
      );
    }
    return this.post({
      from: input.fromAccountId,
      to: input.toAccountId,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
  }

  private async post(posting: Posting): Promise<LedgerTransaction> {
    if (toCents(posting.amount) <= 0n) {
      throw new WalletError('INVALID_AMOUNT', 'Amount must be greater than 0');
    }
    const keyLength = posting.idempotencyKey.trim().length;
    if (
      keyLength === 0 ||
      posting.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH
    ) {
      throw new WalletError(
        'INVALID_IDEMPOTENCY_KEY',
        `idempotencyKey must be 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      );
    }

    try {
      const row = await this.prisma.$transaction(
        (tx) => this.postLocked(tx, posting),
        { maxWait: 5_000, timeout: 15_000 },
      );
      return toLedgerTransaction(row);
    } catch (error) {
      // Two requests with the same key but different accounts do not wait
      // for each other's locks; the unique index stops the second insert.
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.transaction.findUnique({
          where: { idempotencyKey: posting.idempotencyKey },
        });
        if (existing) {
          return toLedgerTransaction(replay(existing, posting));
        }
      }
      if (sqlState(error) === LOCK_NOT_AVAILABLE) {
        throw new WalletError(
          'ACCOUNT_BUSY',
          'The account is busy with other operations, retry with the same idempotencyKey',
        );
      }
      throw error;
    }
  }

  /**
   * Runs inside one database transaction (READ COMMITTED).
   *
   * The account rows are locked with SELECT ... FOR UPDATE before anything is
   * read. A concurrent mutation of the same account, from this replica or
   * the other one, waits on that row lock until this transaction commits,
   * and then reads the funds again, including what this one wrote. Locks are
   * taken in ascending id order, so A->B and B->A transfers cannot deadlock.
   */
  private async postLocked(
    tx: Prisma.TransactionClient,
    posting: Posting,
  ): Promise<Transaction> {
    await tx.$queryRaw`SELECT set_config('lock_timeout', '5s', true)`;

    const ids = [posting.from, posting.to]
      .filter((id): id is number => id !== null)
      .sort((a, b) => a - b);
    const accounts = await tx.$queryRaw<{ id: number; currency: string }[]>`
      SELECT id, currency FROM accounts WHERE id = ANY(${ids}::int[]) ORDER BY id FOR UPDATE`;

    const missing = ids.find((id) => !accounts.some((a) => a.id === id));
    if (missing !== undefined) {
      throw new WalletError(
        'ACCOUNT_NOT_FOUND',
        `Account ${missing} not found`,
      );
    }
    if (new Set(accounts.map((a) => a.currency)).size > 1) {
      throw new WalletError(
        'CURRENCY_MISMATCH',
        `Accounts ${ids.join(' and ')} hold different currencies; there are no exchange rates`,
      );
    }

    // Checked under the lock: a retry that raced with the original request
    // sees the original's committed row here.
    const existing = await tx.transaction.findUnique({
      where: { idempotencyKey: posting.idempotencyKey },
    });
    if (existing) {
      return replay(existing, posting);
    }

    if (posting.from !== null) {
      const [funds] = await accountFunds(tx, [posting.from]);
      if (toCents(funds.available) < toCents(posting.amount)) {
        throw new WalletError(
          'INSUFFICIENT_FUNDS',
          `Account ${posting.from} has ${funds.available} available, ${posting.amount} requested`,
        );
      }
    }

    return tx.transaction.create({
      data: {
        accountFromId: posting.from,
        accountToId: posting.to,
        amount: posting.amount,
        status: 'COMPLETED',
        idempotencyKey: posting.idempotencyKey,
      },
    });
  }
}

/** Same key, same request: return the original. Same key, other request: refuse. */
function replay(existing: Transaction, posting: Posting): Transaction {
  const same =
    existing.accountFromId === posting.from &&
    existing.accountToId === posting.to &&
    existing.amount.toFixed(2) === posting.amount;
  if (!same) {
    throw new WalletError(
      'IDEMPOTENCY_KEY_REUSED',
      'This idempotencyKey was already used for a different operation',
    );
  }
  return existing;
}

function toLedgerTransaction(row: Transaction): LedgerTransaction {
  return {
    id: row.id,
    accountFromId: row.accountFromId,
    accountToId: row.accountToId,
    amount: row.amount.toFixed(2),
    status: row.status,
    createdAt: row.createdAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** SQLSTATE of a Postgres error that surfaced through Prisma and the pg adapter. */
function sqlState(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return undefined;
  }
  const cause: unknown = (
    error.meta as { driverAdapterError?: { cause?: unknown } } | undefined
  )?.driverAdapterError?.cause;
  if (typeof cause === 'object' && cause !== null && 'originalCode' in cause) {
    const code = cause.originalCode;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

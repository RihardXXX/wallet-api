import { Injectable } from '@nestjs/common';
import DataLoader from 'dataloader';
import type { TransactionStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  accountFunds,
  AccountFunds,
  accountTransactions,
  AccountTransactionRow,
  monthlyStats,
  MonthlyStatsRow,
} from './ledger.queries.js';
import type { Account } from './wallet.models.js';

export interface WalletLoaders {
  accountsByUser: DataLoader<number, Account[]>;
  fundsByAccount: DataLoader<number, AccountFunds>;
  monthlyStatsByUser: DataLoader<number, MonthlyStatsRow[]>;
  transactionsByAccount(
    statuses: readonly TransactionStatus[],
    first: number,
  ): DataLoader<number, AccountTransactionRow[]>;
}

export interface GraphQLContext {
  loaders: WalletLoaders;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => number) {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) {
      group.push(row);
    } else {
      groups.set(key(row), [row]);
    }
  }
  return (id: number): T[] => groups.get(id) ?? [];
}

/**
 * Builds a fresh set of loaders for every GraphQL request: each field
 * resolver asks for its own account or user, and the loader turns all asks
 * made in one tick into a single SQL query. Nothing is cached across
 * requests, so a balance is never older than the request that reads it.
 */
@Injectable()
export class WalletLoadersFactory {
  constructor(private readonly prisma: PrismaService) {}

  create(): WalletLoaders {
    const prisma = this.prisma;
    const transactionLoaders = new Map<
      string,
      DataLoader<number, AccountTransactionRow[]>
    >();

    return {
      accountsByUser: new DataLoader(async (userIds) => {
        const accounts = await prisma.account.findMany({
          where: { userId: { in: [...userIds] } },
          select: { id: true, userId: true, currency: true },
          orderBy: { id: 'asc' },
        });
        const byUser = groupBy(accounts, (account) => account.userId);
        return userIds.map(byUser);
      }),

      fundsByAccount: new DataLoader(async (accountIds) => {
        const rows = await accountFunds(prisma, accountIds);
        const byAccount = new Map(rows.map((row) => [row.accountId, row]));
        return accountIds.map(
          (id) =>
            byAccount.get(id) ?? new Error(`No funds row for account ${id}`),
        );
      }),

      monthlyStatsByUser: new DataLoader(async (userIds) => {
        const rows = await monthlyStats(prisma, userIds);
        return userIds.map(groupBy(rows, (row) => row.userId));
      }),

      // Field arguments are part of the batch: accounts asked with the same
      // (statuses, first) share one query.
      transactionsByAccount(statuses, first) {
        const key = `${[...statuses].sort().join(',')}|${first}`;
        let loader = transactionLoaders.get(key);
        if (!loader) {
          loader = new DataLoader(async (accountIds) => {
            const rows = await accountTransactions(
              prisma,
              accountIds,
              statuses,
              first,
            );
            return accountIds.map(groupBy(rows, (row) => row.accountId));
          });
          transactionLoaders.set(key, loader);
        }
        return loader;
      },
    };
  }
}

import {
  Args,
  Context,
  Int,
  Parent,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { GraphQLError } from 'graphql';
import { MoneyScalar } from '../common/money.scalar.js';
import { TransactionStatus } from '../generated/prisma/enums.js';
import type { WalletLoaders } from './wallet.loaders.js';
import { Account, AccountTransaction } from './wallet.models.js';

const MAX_TRANSACTIONS = 1000;

@Resolver(() => Account)
export class AccountResolver {
  @ResolveField(() => MoneyScalar, {
    description: 'Settled money: completed incoming minus completed outgoing',
  })
  async balance(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<string> {
    return (await loaders.fundsByAccount.load(account.id)).balance;
  }

  @ResolveField(() => MoneyScalar, {
    description:
      'Balance minus outgoing holds that are still open: what can be spent now',
  })
  async available(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<string> {
    return (await loaders.fundsByAccount.load(account.id)).available;
  }

  @ResolveField(() => [AccountTransaction], {
    description: `Newest first. Only completed ones by default, so their amounts add up to the balance.`,
  })
  transactions(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
    @Args('statuses', {
      type: () => [TransactionStatus],
      defaultValue: [TransactionStatus.COMPLETED],
    })
    statuses: TransactionStatus[],
    @Args('first', {
      type: () => Int,
      defaultValue: 100,
      description: `At most ${MAX_TRANSACTIONS}`,
    })
    first: number,
  ): Promise<AccountTransaction[]> {
    if (first < 0 || first > MAX_TRANSACTIONS) {
      throw new GraphQLError(
        `first must be between 0 and ${MAX_TRANSACTIONS}`,
        {
          extensions: { code: 'BAD_USER_INPUT' },
        },
      );
    }
    return loaders.transactionsByAccount(statuses, first).load(account.id);
  }
}

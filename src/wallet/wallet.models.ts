import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MoneyScalar } from '../common/money.scalar.js';
import { TransactionStatus } from '../generated/prisma/enums.js';

registerEnumType(TransactionStatus, {
  name: 'TransactionStatus',
  valuesMap: {
    HELD: { description: 'Funds reserved, not settled yet' },
    COMPLETED: { description: 'Settled' },
    FAILED: { description: 'Did not go through; moves no money' },
  },
});

@ObjectType()
export class User {
  @Field(() => Int)
  id!: number;

  @Field()
  name!: string;
}

@ObjectType()
export class Account {
  @Field(() => Int)
  id!: number;

  @Field({ description: 'ISO 4217 code' })
  currency!: string;
}

@ObjectType({ description: 'A transaction as seen from one account' })
export class AccountTransaction {
  @Field(() => Int)
  id!: number;

  @Field(() => MoneyScalar, {
    description:
      'Signed relative to the account: positive when money came in, negative when it left',
  })
  amount!: string;

  @Field(() => TransactionStatus)
  status!: TransactionStatus;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => Int, {
    nullable: true,
    description:
      'Account on the other side; null for an external deposit or withdrawal',
  })
  counterpartyAccountId!: number | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Transaction this one settles, cancels or refunds',
  })
  parentId!: number | null;
}

@ObjectType({
  description:
    'Completed money flow of a user in one calendar month (UTC) and one currency',
})
export class MonthlyStats {
  @Field({ description: 'YYYY-MM, cut in UTC' })
  month!: string;

  @Field({ description: 'Amounts of this row are in this currency' })
  currency!: string;

  @Field(() => MoneyScalar, {
    description:
      'Money received from other users or from outside, net of reversals',
  })
  income!: string;

  @Field(() => MoneyScalar, {
    description:
      'Money spent, net of refunds received in this month (negative when refunds exceed spending)',
  })
  expense!: string;

  @Field(() => Int, { description: 'Transactions counted in this row' })
  count!: number;
}

@ObjectType('Transaction', { description: 'A ledger entry' })
export class LedgerTransaction {
  @Field(() => Int)
  id!: number;

  @Field(() => Int, {
    nullable: true,
    description: 'Debited account; null for a deposit',
  })
  accountFromId!: number | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Credited account; null for a withdrawal',
  })
  accountToId!: number | null;

  @Field(() => MoneyScalar, { description: 'Always positive' })
  amount!: string;

  @Field(() => TransactionStatus)
  status!: TransactionStatus;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;
}

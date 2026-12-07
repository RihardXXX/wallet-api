import { Field, InputType, Int } from '@nestjs/graphql';
import { MoneyScalar } from '../common/money.scalar.js';

const IDEMPOTENCY_KEY_DESCRIPTION =
  'Unique per operation, chosen by the client (e.g. a UUID). Retrying with the same key returns the original transaction instead of moving money again.';

@InputType()
export class DepositInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => MoneyScalar)
  amount!: string;

  @Field({ description: IDEMPOTENCY_KEY_DESCRIPTION })
  idempotencyKey!: string;
}

@InputType()
export class WithdrawInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => MoneyScalar)
  amount!: string;

  @Field({ description: IDEMPOTENCY_KEY_DESCRIPTION })
  idempotencyKey!: string;
}

@InputType()
export class TransferInput {
  @Field(() => Int)
  fromAccountId!: number;

  @Field(() => Int)
  toAccountId!: number;

  @Field(() => MoneyScalar)
  amount!: string;

  @Field({ description: IDEMPOTENCY_KEY_DESCRIPTION })
  idempotencyKey!: string;
}

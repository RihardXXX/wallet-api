import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { LedgerService } from './ledger.service.js';
import { DepositInput, TransferInput, WithdrawInput } from './wallet.inputs.js';
import { LedgerTransaction } from './wallet.models.js';

@Resolver(() => LedgerTransaction)
export class LedgerResolver {
  constructor(private readonly ledger: LedgerService) {}

  @Mutation(() => LedgerTransaction, {
    description: 'Credit an account with money from outside the system',
  })
  deposit(@Args('input') input: DepositInput): Promise<LedgerTransaction> {
    return this.ledger.deposit(input);
  }

  @Mutation(() => LedgerTransaction, {
    description:
      'Debit an account to outside the system; needs enough available funds',
  })
  withdraw(@Args('input') input: WithdrawInput): Promise<LedgerTransaction> {
    return this.ledger.withdraw(input);
  }

  @Mutation(() => LedgerTransaction, {
    description:
      'Move money between two accounts of the same currency; needs enough available funds',
  })
  transfer(@Args('input') input: TransferInput): Promise<LedgerTransaction> {
    return this.ledger.transfer(input);
  }
}

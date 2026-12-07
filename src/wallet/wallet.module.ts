import { Module } from '@nestjs/common';
import { AccountResolver } from './account.resolver.js';
import { LedgerResolver } from './ledger.resolver.js';
import { LedgerService } from './ledger.service.js';
import { UserResolver } from './user.resolver.js';
import { WalletLoadersFactory } from './wallet.loaders.js';

@Module({
  providers: [
    UserResolver,
    AccountResolver,
    LedgerResolver,
    LedgerService,
    WalletLoadersFactory,
  ],
  exports: [WalletLoadersFactory],
})
export class WalletModule {}

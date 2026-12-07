import { Module } from '@nestjs/common';
import { AccountResolver } from './account.resolver.js';
import { UserResolver } from './user.resolver.js';
import { WalletLoadersFactory } from './wallet.loaders.js';

@Module({
  providers: [UserResolver, AccountResolver, WalletLoadersFactory],
  exports: [WalletLoadersFactory],
})
export class WalletModule {}

import {
  Args,
  Context,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { PrismaService } from '../prisma/prisma.service.js';
import type { WalletLoaders } from './wallet.loaders.js';
import { Account, MonthlyStats, User } from './wallet.models.js';

@Resolver(() => User)
export class UserResolver {
  constructor(private readonly prisma: PrismaService) {}

  @Query(() => User, {
    nullable: true,
    description:
      'Exact, case-sensitive match on the name; null if there is no such user',
  })
  user(@Args('name') name: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { name },
      select: { id: true, name: true },
    });
  }

  @ResolveField(() => [Account])
  accounts(
    @Parent() user: User,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<Account[]> {
    return loaders.accountsByUser.load(user.id);
  }

  @ResolveField(() => [MonthlyStats], {
    description: 'Ordered by month, then currency',
  })
  monthlyStats(
    @Parent() user: User,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<MonthlyStats[]> {
    return loaders.monthlyStatsByUser.load(user.id);
  }
}

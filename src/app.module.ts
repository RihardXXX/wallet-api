import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Logger, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { AppResolver } from './app.resolver.js';
import { MoneyScalar } from './common/money.scalar.js';
import { HealthController } from './health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import {
  GraphQLContext,
  WalletLoadersFactory,
} from './wallet/wallet.loaders.js';
import { WalletModule } from './wallet/wallet.module.js';

const logger = new Logger('GraphQL');

@Module({
  imports: [
    PrismaModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [WalletModule],
      inject: [WalletLoadersFactory],
      useFactory: (loaders: WalletLoadersFactory): ApolloDriverConfig => {
        // Off by default in production; docker-compose turns it on so the
        // schema can be explored at http://localhost:3000/graphql.
        const exploreSchema = process.env.GRAPHQL_INTROSPECTION === 'true';
        return {
          autoSchemaFile: true,
          sortSchema: true,
          resolvers: { Money: MoneyScalar },
          playground: false,
          introspection: exploreSchema,
          plugins: exploreSchema
            ? [ApolloServerPluginLandingPageLocalDefault()]
            : [],
          context: (): GraphQLContext => ({ loaders: loaders.create() }),
          formatError: (formatted, error) => {
            if (formatted.extensions?.code !== 'INTERNAL_SERVER_ERROR') {
              return formatted;
            }
            // Unexpected failures (database, bugs) are logged in full but
            // not shown to the client: their messages may contain SQL.
            logger.error(error);
            return {
              message: 'Internal server error',
              path: formatted.path,
              extensions: { code: 'INTERNAL_SERVER_ERROR' },
            };
          },
        };
      },
    }),
    WalletModule,
  ],
  controllers: [HealthController],
  providers: [AppResolver],
})
export class AppModule {}

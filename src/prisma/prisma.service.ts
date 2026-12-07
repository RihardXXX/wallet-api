import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: process.env.DATABASE_URL,
        // Per replica: replicas x pool size must stay below max_connections.
        max: Number(process.env.DB_POOL_SIZE ?? 10),
        // Fail instead of queueing forever when every connection is busy.
        connectionTimeoutMillis: 5_000,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

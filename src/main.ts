import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // On SIGTERM (docker stop, rolling update) finish in-flight requests and
  // close the database pool instead of dropping connections.
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
  Logger.log(`Listening on ${await app.getUrl()}`, 'Bootstrap');
}

await bootstrap();

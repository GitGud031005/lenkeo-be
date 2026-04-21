import { NestFactory } from '@nestjs/core';
// import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { nodeEnvConfig } from './common/config';
import type { NodeEnvConfig } from './common/config';
import { RedisIoAdapter } from './common/ws';

// BigInt cannot be serialised by JSON.stringify by default.
// Prisma returns BigInt for orderCode — this prevents runtime crashes.
/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access */
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};
/* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access */

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const { port, corsOrigin } = app.get<NodeEnvConfig>(nodeEnvConfig.KEY);

  const redisIoAdapter = new RedisIoAdapter(app);
  redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  app.use(cookieParser());

  app.setGlobalPrefix('api');

  // app.useGlobalPipes(
  //   new ValidationPipe({
  //     whitelist: true,
  //     forbidNonWhitelisted: true,
  //     transform: true,
  //   }),
  // );
  // use global validation APP_PIPE in AppModule instead for both REST and WebSocket contexts

  await app.listen(port, '0.0.0.0');
}
void bootstrap();

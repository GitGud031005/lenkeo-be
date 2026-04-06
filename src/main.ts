import { NestFactory } from '@nestjs/core';
// import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { nodeEnvConfig } from './common/config';
import type { NodeEnvConfig } from './common/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const { port, corsOrigin } = app.get<NodeEnvConfig>(nodeEnvConfig.KEY);

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
  });

  app.use(cookieParser());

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
bootstrap();

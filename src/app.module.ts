import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import {
  authConfig,
  databaseConfig,
  minioConfig,
  nodeEnvConfig,
  redisConfig,
} from './common/config';
import { MinioModule } from './minio/minio.module';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        nodeEnvConfig,
        authConfig,
        databaseConfig,
        redisConfig,
        minioConfig,
      ],
      cache: true,
    }),
    PrismaModule,
    MinioModule,
    UsersModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

import { Module } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { BullConfigModule } from './bull/bull.module';
import { ValidationPipe } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import {
  authConfig,
  databaseConfig,
  emailConfig,
  fcmConfig,
  minioConfig,
  nodeEnvConfig,
  payosConfig,
  payosPayoutConfig,
  redisConfig,
} from './common/config';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards';
import { FcmModule } from './fcm/fcm.module';
import { MinioModule } from './minio/minio.module';
import { EmailModule } from './email/email.module';
import { ChatModule } from './chat/chat.module';
import { NotificationModule } from './notification/notification.module';
import { PaymentModule } from './payment/payment.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { SocialModule } from './social/social.module';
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
        emailConfig,
        minioConfig,
        payosConfig,
        payosPayoutConfig,
        fcmConfig,
      ],
      cache: true,
    }),
    BullConfigModule,
    PrismaModule,
    RedisModule,
    MinioModule,
    FcmModule,
    EmailModule,
    UsersModule,
    AuthModule,
    ChatModule,
    NotificationModule,
    PaymentModule,
    SocialModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
  ],
})
export class AppModule {}

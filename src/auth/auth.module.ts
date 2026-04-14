import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { BullModule } from '@nestjs/bullmq';
import { ConfigType } from '@nestjs/config';
import type { StringValue } from 'ms';
import { authConfig } from '../common/config';
import { UsersModule } from '../users/users.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AuthProcessor } from './auth.processor';
import { JwtAuthGuard } from './guards';
import { JwtStrategy, JwtRefreshStrategy, GoogleStrategy } from './strategies';
import { AUTH_QUEUE } from './auth.constants';

@Module({
  imports: [
    UsersModule,
    PassportModule.register({ session: false }),
    BullModule.registerQueue({ name: AUTH_QUEUE }),
    JwtModule.registerAsync({
      inject: [authConfig.KEY],
      useFactory: (config: ConfigType<typeof authConfig>) => ({
        secret: config.jwtSecret,
        signOptions: { expiresIn: config.jwtAccessExpiry as StringValue },
      }),
    }),
  ],
  providers: [
    AuthService,
    AuthProcessor,
    JwtStrategy,
    JwtRefreshStrategy,
    GoogleStrategy,
    JwtAuthGuard,
  ],
  controllers: [AuthController],
  exports: [JwtAuthGuard],
})
export class AuthModule {}

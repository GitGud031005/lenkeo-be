import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigType } from '@nestjs/config';
import { authConfig } from '../common/config';
import { UsersModule } from '../users/users.module';
import { NotificationModule } from '../notification/notification.module';
import { WsJwtGuard } from '../common/ws';
import { ChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [
    UsersModule,
    NotificationModule,
    // Verification-only JwtModule — no signOptions needed.
    // Do NOT use this module's JwtService to sign tokens.
    JwtModule.registerAsync({
      inject: [authConfig.KEY],
      useFactory: (config: ConfigType<typeof authConfig>) => ({
        secret: config.jwtSecret,
      }),
    }),
  ],
  controllers: [ChatController],
  providers: [WsJwtGuard, ChatGateway, ChatService],
  exports: [ChatService],
})
export class ChatModule {}

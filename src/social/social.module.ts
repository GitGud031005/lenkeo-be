import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { SocialController } from './social.controller';
import { SocialService } from './social.service';

@Module({
  imports: [NotificationModule],
  controllers: [SocialController],
  providers: [SocialService],
})
export class SocialModule {}

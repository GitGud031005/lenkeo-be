import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { FcmService } from '../fcm/fcm.service';
import { NotificationService } from './notification.service';
import {
  NotificationQueryDto,
  RegisterFcmTokenDto,
  RemoveFcmTokenDto,
  UpdateNotificationSettingsDto,
} from './dto';

@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly fcmService: FcmService,
  ) {}

  @Get()
  findAll(
    @CurrentUser() user: { id: string },
    @Query() query: NotificationQueryDto,
  ) {
    return this.notificationService.findByUser(
      user.id,
      query.page,
      query.limit,
    );
  }

  @Get('unread-count')
  async getUnreadCount(@CurrentUser() user: { id: string }) {
    const count = await this.notificationService.getUnreadCount(user.id);
    return { count };
  }

  @Get('settings')
  getSettings(@CurrentUser() user: { id: string }) {
    return this.notificationService.getSettings(user.id);
  }

  @Patch('read-all')
  markAllAsRead(@CurrentUser() user: { id: string }) {
    return this.notificationService.markAllAsRead(user.id);
  }

  @Patch('settings')
  updateSettings(
    @CurrentUser() user: { id: string },
    @Body() dto: UpdateNotificationSettingsDto,
  ) {
    return this.notificationService.updateSettings(user.id, dto);
  }

  @Patch(':id/read')
  markAsRead(
    @CurrentUser() user: { id: string },
    @Param('id') notificationId: string,
  ) {
    return this.notificationService.markAsRead(user.id, notificationId);
  }

  // ─── FCM token management ───────────────────────────────────────

  @Post('fcm-token')
  registerFcmToken(
    @CurrentUser() user: { id: string },
    @Body() dto: RegisterFcmTokenDto,
  ) {
    return this.fcmService.registerToken(user.id, dto.token, dto.deviceId);
  }

  // POST instead of DELETE: some HTTP proxies and clients (e.g. older browsers,
  // certain mobile SDKs) strip the request body on DELETE requests, making it
  // impossible to pass the token. A named action route avoids this reliably.
  @Post('fcm-token/remove')
  removeFcmToken(
    @CurrentUser() user: { id: string },
    @Body() dto: RemoveFcmTokenDto,
  ) {
    return this.fcmService.removeToken(user.id, dto.token);
  }
}

import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { CurrentUser } from '../auth/decorators';
import { ReportUserDto, SendFriendRequestDto } from './dto';
import { SocialService } from './social.service';

@Controller('social')
export class SocialController {
  constructor(private readonly socialService: SocialService) {}

  /**
   * POST /social/friend-requests
   * Sends a friend request to the specified receiver.
   */
  @Post('friend-requests')
  sendFriendRequest(
    @Body() dto: SendFriendRequestDto,
    @CurrentUser() user: User,
  ) {
    return this.socialService.sendFriendRequest(user.id, dto.receiverId);
  }

  /**
   * DELETE /social/friend-requests/:userId
   * Cancels a pending friend request (sent or received) with the target user.
   */
  @Delete('friend-requests/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancelFriendRequest(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: User,
  ) {
    return this.socialService.cancelFriendRequest(user.id, userId);
  }

  /**
   * DELETE /social/friends/:userId
   * Removes an accepted friendship with the target user.
   */
  @Delete('friends/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeFriend(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: User,
  ) {
    return this.socialService.removeFriend(user.id, userId);
  }

  /**
   * POST /social/report/:userId
   * Files a report against the target user.
   */
  @Post('report/:userId')
  reportUser(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ReportUserDto,
    @CurrentUser() user: User,
  ) {
    return this.socialService.reportUser(user.id, userId, dto.reason);
  }
}

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import type { SendNotificationPayload } from '../notification/interfaces';

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  /**
   * Sends a friend request from requester to receiver.
   * Returns the resulting friendship status.
   */
  async sendFriendRequest(
    requesterId: string,
    receiverId: string,
  ): Promise<{ status: string }> {
    if (requesterId === receiverId) {
      throw new BadRequestException('Cannot send a friend request to yourself');
    }

    try {
      const existing = await this.prisma.client.friendship.findFirst({
        where: {
          OR: [
            { requesterId, receiverId },
            { requesterId: receiverId, receiverId: requesterId },
          ],
        },
      });

      if (existing) {
        if (existing.status === 'ACCEPTED')
          throw new BadRequestException('You are already friends');
        if (existing.status === 'PENDING')
          throw new BadRequestException('Friend request already pending');
      }

      const receiver = await this.prisma.client.user.findUnique({
        where: { id: receiverId },
        select: { id: true },
      });
      if (!receiver) throw new NotFoundException('User not found');

      const friendship = await this.prisma.client.friendship.create({
        data: { requesterId, receiverId, status: 'PENDING' },
      });

      const payload: SendNotificationPayload = {
        receiverId,
        senderId: requesterId,
        type: 'FRIEND_REQUEST',
        title: 'New Friend Request',
        message: 'You have a new friend request',
        relatedId: requesterId,
        link: `/users/${requesterId}/profile`,
      };
      await this.notificationService.send(payload).catch((err: unknown) => {
        this.logger.warn(
          `Failed to send friend-request notification: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

      return { status: friendship.status };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send friend request: ${message}`);
      throw new BadRequestException('Failed to send friend request');
    }
  }

  /**
   * Cancels a PENDING friend request between the current user and target.
   * Works regardless of which side sent the original request.
   */
  async cancelFriendRequest(
    currentUserId: string,
    targetUserId: string,
  ): Promise<void> {
    try {
      const friendship = await this.prisma.client.friendship.findFirst({
        where: {
          OR: [
            {
              requesterId: currentUserId,
              receiverId: targetUserId,
              status: 'PENDING',
            },
            {
              requesterId: targetUserId,
              receiverId: currentUserId,
              status: 'PENDING',
            },
          ],
        },
      });

      if (!friendship)
        throw new NotFoundException('No pending friend request found');

      await this.prisma.client.friendship.delete({
        where: {
          requesterId_receiverId: {
            requesterId: friendship.requesterId,
            receiverId: friendship.receiverId,
          },
        },
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to cancel friend request: ${message}`);
      throw new BadRequestException('Failed to cancel friend request');
    }
  }

  /** Removes an accepted friendship between the current user and the friend. */
  async removeFriend(currentUserId: string, friendId: string): Promise<void> {
    try {
      const friendship = await this.prisma.client.friendship.findFirst({
        where: {
          OR: [
            {
              requesterId: currentUserId,
              receiverId: friendId,
              status: 'ACCEPTED',
            },
            {
              requesterId: friendId,
              receiverId: currentUserId,
              status: 'ACCEPTED',
            },
          ],
        },
      });

      if (!friendship) throw new NotFoundException('Friendship not found');

      await this.prisma.client.friendship.delete({
        where: {
          requesterId_receiverId: {
            requesterId: friendship.requesterId,
            receiverId: friendship.receiverId,
          },
        },
      });
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to remove friend: ${message}`);
      throw new BadRequestException('Failed to remove friend');
    }
  }

  /** Files a report against the target user. Returns the new report id. */
  async reportUser(
    reporterId: string,
    reportedId: string,
    reason: string,
  ): Promise<{ id: string }> {
    if (reporterId === reportedId) {
      throw new BadRequestException('Cannot report yourself');
    }

    try {
      const reported = await this.prisma.client.user.findUnique({
        where: { id: reportedId },
        select: { id: true },
      });
      if (!reported) throw new NotFoundException('User not found');

      const report = await this.prisma.client.userReport.create({
        data: { reporterId, reportedId, reason },
      });

      return { id: report.id };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to report user ${reportedId}: ${message}`);
      throw new BadRequestException('Failed to report user');
    }
  }
}

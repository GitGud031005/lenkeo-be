import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { NotiType, Notification } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  NOTIFICATION_PAGE_SIZE,
  NOTIFICATION_QUEUE,
  SEND_NOTIFICATION_JOB,
  TTL_UNREAD_COUNT,
  TTL_NOTI_SETTINGS,
} from './notification.constants';
import type { SendNotificationPayload } from './interfaces';
import type { UpdateNotificationSettingsDto } from './dto';

const NOTI_TYPE_TO_SETTING: Record<string, string> = {
  PAYMENT_RECEIVED: 'paymentReceived',
  PAYMENT_DEBT: 'paymentDebt',
  SESSION_REQUEST: 'sessionRequest',
  SESSION_INVITE: 'sessionInvite',
  SESSION_ACCEPTED: 'sessionAccepted',
  SESSION_UPDATE: 'sessionUpdate',
  SESSION_COMPLETED: 'sessionCompleted',
  SESSION_KICKED: 'sessionKicked',
  SESSION_TOMORROW: 'sessionTomorrow',
  SESSION_SOON: 'sessionSoon',
  FRIEND_REQUEST: 'friendRequest',
  CHAT_MESSAGE: 'chatMessage',
};

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue,
  ) {}

  // ─── Send (enqueue) ──────────────────────────────────────────────

  async send(payload: SendNotificationPayload): Promise<void> {
    try {
      await this.queue.add(SEND_NOTIFICATION_JOB, payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to enqueue notification: ${message}`);
    }
  }

  // ─── Process (called by processor) ────────────────────────────────

  async processNotification(
    payload: SendNotificationPayload,
  ): Promise<Notification | null> {
    // 1. Always persist to DB regardless of user settings
    const notification = await this.prisma.client.notification.create({
      data: {
        receiverId: payload.receiverId,
        senderId: payload.senderId ?? null,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        relatedId: payload.relatedId ?? null,
        link: payload.link ?? null,
      },
    });

    // 2. Invalidate unread count cache
    try {
      await this.redis.del(`notification:unread:${payload.receiverId}`);
    } catch (error) {
      this.logger.warn(`Redis unread invalidation failed: ${error}`);
    }

    return notification;
  }

  // ─── Queries ──────────────────────────────────────────────────────

  async findByUser(userId: string, page = 1, limit = NOTIFICATION_PAGE_SIZE) {
    const skip = (page - 1) * limit;

    try {
      const [data, total] = await Promise.all([
        this.prisma.client.notification.findMany({
          where: { receiverId: userId },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        this.prisma.client.notification.count({
          where: { receiverId: userId },
        }),
      ]);

      return { data, total, page, limit };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to fetch notifications: ${message}`);
      throw new BadRequestException('Failed to fetch notifications.');
    }
  }

  async getUnreadCount(userId: string): Promise<number> {
    try {
      const cached = await this.redis.get<number>(
        `notification:unread:${userId}`,
      );
      if (cached !== null) return cached;
    } catch (error) {
      this.logger.warn(`Redis read failed for unread count: ${error}`);
    }

    try {
      const count = await this.prisma.client.notification.count({
        where: { receiverId: userId, isRead: false },
      });

      try {
        await this.redis.set(
          `notification:unread:${userId}`,
          count,
          TTL_UNREAD_COUNT,
        );
      } catch (error) {
        this.logger.warn(`Redis write failed for unread count: ${error}`);
      }

      return count;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get unread count: ${message}`);
      throw new BadRequestException('Failed to get unread count.');
    }
  }

  // ─── Mark read ────────────────────────────────────────────────────

  async markAsRead(userId: string, notificationId: string) {
    try {
      const notification = await this.prisma.client.notification.findUnique({
        where: { id: notificationId },
      });

      if (!notification || notification.receiverId !== userId) {
        throw new BadRequestException('Notification not found.');
      }

      if (notification.isRead) return notification;

      const updated = await this.prisma.client.notification.update({
        where: { id: notificationId },
        data: { isRead: true },
      });

      try {
        // Decrement by 1 — avoids a full DB COUNT on next read.
        // If the key didn't exist or goes negative, remove the stale entry.
        const newCount = await this.redis.incr(
          `notification:unread:${userId}`,
          -1,
        );
        if (newCount < 0) {
          await this.redis.del(`notification:unread:${userId}`);
        }
      } catch (error) {
        this.logger.warn(`Redis unread count update failed: ${error}`);
      }

      return updated;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to mark notification as read: ${message}`);
      throw new BadRequestException('Failed to mark notification as read.');
    }
  }

  async markAllAsRead(userId: string): Promise<void> {
    try {
      await this.prisma.client.notification.updateMany({
        where: { receiverId: userId, isRead: false },
        data: { isRead: true },
      });

      try {
        // We know the exact new count is 0 — set directly instead of deleting.
        await this.redis.set(
          `notification:unread:${userId}`,
          0,
          TTL_UNREAD_COUNT,
        );
      } catch (error) {
        this.logger.warn(`Redis unread count update failed: ${error}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to mark all as read: ${message}`);
      throw new BadRequestException(
        'Failed to mark all notifications as read.',
      );
    }
  }

  // ─── Settings ─────────────────────────────────────────────────────

  async getSettings(userId: string) {
    const cacheKey = `notification:settings:${userId}`;

    try {
      const cached = await this.redis.get<Record<string, unknown>>(cacheKey);
      if (cached) return cached;
    } catch (error) {
      this.logger.warn(`Redis read failed for notification settings: ${error}`);
    }

    try {
      const row = await this.prisma.client.userNotificationSetting.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });

      try {
        await this.redis.set(cacheKey, row, TTL_NOTI_SETTINGS);
      } catch (error) {
        this.logger.warn(
          `Redis write failed for notification settings: ${error}`,
        );
      }

      return row;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get notification settings: ${message}`);
      throw new BadRequestException('Failed to get notification settings.');
    }
  }

  async updateSettings(userId: string, dto: UpdateNotificationSettingsDto) {
    try {
      const updated = await this.prisma.client.userNotificationSetting.upsert({
        where: { userId },
        create: { userId, ...dto },
        update: dto,
      });

      try {
        await this.redis.del(`notification:settings:${userId}`);
      } catch (error) {
        this.logger.warn(`Redis settings invalidation failed: ${error}`);
      }

      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to update notification settings: ${message}`);
      throw new BadRequestException('Failed to update notification settings.');
    }
  }

  async isNotificationEnabled(
    userId: string,
    type: NotiType,
  ): Promise<boolean> {
    const cacheKey = `notification:settings:${userId}`;

    let settings: Record<string, unknown> | null = null;
    try {
      settings = await this.redis.get<Record<string, unknown>>(cacheKey);
    } catch (error) {
      this.logger.warn(`Redis read failed for notification settings: ${error}`);
    }

    if (!settings) {
      const row = await this.prisma.client.userNotificationSetting.findUnique({
        where: { userId },
      });

      // No settings record → all disabled by default (user must opt-in for push)
      if (!row) return false;

      settings = row as Record<string, unknown>;
      try {
        await this.redis.set(cacheKey, settings, TTL_NOTI_SETTINGS);
      } catch (error) {
        this.logger.warn(
          `Redis write failed for notification settings: ${error}`,
        );
      }
    }

    const field = NOTI_TYPE_TO_SETTING[type];
    if (!field) return true;

    return settings[field] as boolean;
  }
}

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { app, messaging } from 'firebase-admin';
import type { FcmConfig } from '../common/config';
import { fcmConfig } from '../common/config';
import { PrismaService } from '../prisma/prisma.service';
import { FCM_APP } from './fcm.constants';

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private readonly messaging: messaging.Messaging;

  constructor(
    @Inject(FCM_APP) private readonly firebaseApp: app.App,
    @Inject(fcmConfig.KEY) private readonly config: FcmConfig,
    private readonly prisma: PrismaService,
  ) {
    this.messaging = this.firebaseApp.messaging();
  }

  // ─── Token management ─────────────────────────────────────────────

  async registerToken(
    userId: string,
    token: string,
    deviceId?: string,
  ): Promise<void> {
    try {
      await this.prisma.client.fcmToken.upsert({
        where: { token },
        create: { userId, token, deviceId },
        update: { userId, deviceId },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to register FCM token: ${message}`);
      throw new BadRequestException('Failed to register FCM token.');
    }
  }

  async removeToken(userId: string, token: string): Promise<void> {
    try {
      const existing = await this.prisma.client.fcmToken.findUnique({
        where: { token },
      });

      if (!existing || existing.userId !== userId) {
        throw new BadRequestException('FCM token not found.');
      }

      await this.prisma.client.fcmToken.delete({
        where: { token },
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to remove FCM token: ${message}`);
      throw new BadRequestException('Failed to remove FCM token.');
    }
  }

  // ─── Push notification ────────────────────────────────────────────

  async sendToUser(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    const tokens = await this.prisma.client.fcmToken.findMany({
      where: { userId },
      select: { token: true },
    });

    if (tokens.length === 0) return;

    const fcmTokens = tokens.map((t) => t.token);

    // sendEachForMulticast accepts max 500 tokens per call
    const CHUNK_SIZE = 500;
    for (let i = 0; i < fcmTokens.length; i += CHUNK_SIZE) {
      const chunk = fcmTokens.slice(i, i + CHUNK_SIZE);
      await this.sendChunk(userId, chunk, title, body, data);
    }
  }

  private async sendChunk(
    userId: string,
    fcmTokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    try {
      const response = await this.messaging.sendEachForMulticast({
        tokens: fcmTokens,
        notification: { title, body },
        data,
        webpush: {
          notification: {
            ...(this.config.iconUrl && { icon: this.config.iconUrl }),
          },
          fcmOptions: { link: data?.['link'] ?? '/' },
        },
      });

      // Clean up invalid tokens
      if (response.failureCount > 0) {
        const invalidTokens: string[] = [];
        response.responses.forEach((res, idx) => {
          if (
            res.error &&
            (res.error.code === 'messaging/registration-token-not-registered' ||
              res.error.code === 'messaging/invalid-registration-token')
          ) {
            invalidTokens.push(fcmTokens[idx]);
          }
        });

        if (invalidTokens.length > 0) {
          await this.prisma.client.fcmToken.deleteMany({
            where: { token: { in: invalidTokens } },
          });
          this.logger.warn(
            `Removed ${invalidTokens.length} invalid FCM token(s) for user ${userId}`,
          );
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`FCM send failed for user ${userId}: ${message}`);
    }
  }
}

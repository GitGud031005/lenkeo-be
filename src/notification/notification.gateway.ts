import { Inject, Logger, UseGuards } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Socket, Namespace } from 'socket.io';
import type { Notification } from '@prisma/client';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import type { JwtPayload } from '../auth/interfaces';
import { WsJwtGuard } from '../common/ws';
import { NotificationService } from './notification.service';
import { MarkNotificationReadDto } from './dto';
import { wsExtractToken } from '../common/ws';

const corsOrigin = process.env['CORS_ORIGIN'] ?? '*';

@WebSocketGateway({ cors: { origin: corsOrigin }, namespace: '/notifications' })
@UseGuards(WsJwtGuard)
export class NotificationGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Namespace;

  private readonly logger = new Logger(NotificationGateway.name);

  constructor(
    private readonly notificationService: NotificationService,
    private readonly jwtService: JwtService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  // ─── Lifecycle ────────────────────────────────────────────────────

  async handleConnection(client: Socket) {
    const token = wsExtractToken(client);

    if (!token) {
      this.logger.warn(`Client ${client.id} rejected: missing token`);
      client.disconnect();
      return;
    }

    try {
      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret: this.config.jwtSecret,
      });
      (client.data as Record<string, unknown>).userId = payload.sub;
      await client.join(`user_${payload.sub}`);
      this.logger.log(
        `Client connected: ${client.id} (userId: ${payload.sub})`,
      );

      // Send current unread count on connect
      const unreadCount = await this.notificationService.getUnreadCount(
        payload.sub,
      );
      client.emit('unreadCount', { count: unreadCount });
    } catch {
      this.logger.warn(`Client ${client.id} rejected: invalid token`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  // ─── Message handlers ────────────────────────────────────────────

  @SubscribeMessage('markAsRead')
  async handleMarkAsRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: MarkNotificationReadDto,
  ) {
    const userId = this.getUserId(client);

    try {
      const notification = await this.notificationService.markAsRead(
        userId,
        dto.notificationId,
      );
      const unreadCount = await this.notificationService.getUnreadCount(userId);
      return { event: 'markedAsRead', data: { notification, unreadCount } };
    } catch (error) {
      if (error instanceof WsException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new WsException(message);
    }
  }

  @SubscribeMessage('markAllAsRead')
  async handleMarkAllAsRead(@ConnectedSocket() client: Socket) {
    const userId = this.getUserId(client);

    try {
      await this.notificationService.markAllAsRead(userId);
      return { event: 'allMarkedAsRead', data: { unreadCount: 0 } };
    } catch (error) {
      if (error instanceof WsException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new WsException(message);
    }
  }

  // ─── Emit to user (called by processor) ───────────────────────────

  isUserOnline(userId: string): boolean {
    const room = this.server.adapter.rooms.get(`user_${userId}`);
    return !!room && room.size > 0;
  }

  emitToUser(userId: string, notification: Notification): void {
    this.server.to(`user_${userId}`).emit('notification', notification);

    void this.notificationService
      .getUnreadCount(userId)
      .then((count) => {
        this.server.to(`user_${userId}`).emit('unreadCount', { count });
      })
      .catch((error) => {
        this.logger.warn(`Failed to emit unread count: ${error}`);
      });
  }

  // ─── Private ──────────────────────────────────────────────────────

  private getUserId(client: Socket): string {
    const userId = (client.data as Record<string, unknown>).userId;
    if (typeof userId !== 'string') {
      throw new WsException('Unauthenticated');
    }
    return userId;
  }
}

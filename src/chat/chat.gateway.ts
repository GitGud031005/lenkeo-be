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
import type { Adapter } from 'socket.io-adapter';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import type { JwtPayload } from '../auth/interfaces';
import { WsJwtGuard } from '../common/ws';
import { NotificationService } from '../notification/notification.service';
import { ChatService } from './chat.service';
import { GetChatHistoryDto, JoinChatDto, SendMessageDto } from './dto';
import { wsExtractToken } from '../common/ws';

const corsOrigin = process.env['CORS_ORIGIN'] ?? '*';

@WebSocketGateway({ cors: { origin: corsOrigin }, namespace: '/chat' })
@UseGuards(WsJwtGuard)
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Namespace;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly notificationService: NotificationService,
    private readonly jwtService: JwtService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  /**
   * Validates JWT on connection and attaches userId to the socket.
   * Guards do NOT run on lifecycle hooks, so we verify manually here.
   */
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
    } catch {
      this.logger.warn(`Client ${client.id} rejected: invalid token`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('joinChat')
  async handleJoinChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinChatDto,
  ) {
    const userId = this.getUserId(client);
    const isMember = await this.chatService.isChatMember(dto.chatId, userId);
    if (!isMember) {
      throw new WsException('You are not a member of this chat');
    }

    await client.join(dto.chatId);
    this.logger.log(`Client ${client.id} joined room ${dto.chatId}`);
  }

  @SubscribeMessage('leaveChat')
  async handleLeaveChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinChatDto,
  ) {
    await client.leave(dto.chatId);
    this.logger.log(`Client ${client.id} left room ${dto.chatId}`);
  }

  @SubscribeMessage('sendMessage')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: SendMessageDto,
  ) {
    const senderId = this.getUserId(client);

    const isMember = await this.chatService.isChatMember(dto.chatId, senderId);
    if (!isMember) {
      throw new WsException('You are not a member of this chat');
    }

    try {
      const savedMessage = await this.chatService.saveMessage(
        dto.chatId,
        senderId,
        dto.content,
        dto.type,
      );

      this.server.to(dto.chatId).emit('newMessage', savedMessage);

      const members = await this.chatService.getChatMembersForNotification(
        dto.chatId,
      );
      this.dispatchNotifications(dto.chatId, senderId, savedMessage, members);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`sendMessage failed: ${message}`);
      throw new WsException('Failed to send message');
    }
  }

  @SubscribeMessage('getChatHistory')
  async handleGetChatHistory(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: GetChatHistoryDto,
  ) {
    const userId = this.getUserId(client);
    const isMember = await this.chatService.isChatMember(dto.chatId, userId);
    if (!isMember) {
      throw new WsException('You are not a member of this chat');
    }

    try {
      const messages = await this.chatService.getChatHistory(
        dto.chatId,
        dto.skip,
        dto.take,
      );
      return { event: 'chatHistory', data: messages };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`getChatHistory failed: ${message}`);
      throw new WsException('Failed to fetch chat history');
    }
  }

  private getUserId(client: Socket): string {
    const userId = (client.data as Record<string, unknown>).userId;
    if (typeof userId !== 'string') {
      throw new WsException('Unauthenticated');
    }
    return userId;
  }

  private dispatchNotifications(
    chatId: string,
    senderId: string,
    saved: {
      content: string;
      sender: { firstName: string; lastName: string } | null;
    },
    members: { userId: string; unreadCount: number }[],
  ): void {
    const adapter = this.server.adapter as unknown as Adapter;
    const chatRoomSockets = adapter.rooms.get(chatId) ?? new Set<string>();
    const senderName = saved.sender
      ? `${saved.sender.firstName} ${saved.sender.lastName}`.trim()
      : 'Unknown';

    for (const { userId, unreadCount } of members) {
      if (userId === senderId) continue;

      const userRoomSockets =
        adapter.rooms.get(`user_${userId}`) ?? new Set<string>();

      const isViewingChat =
        userRoomSockets.size > 0 &&
        [...userRoomSockets].some((sid) => chatRoomSockets.has(sid));

      // WS in-app badge for online users not viewing the chat
      if (userRoomSockets.size > 0 && !isViewingChat) {
        this.server.to(`user_${userId}`).emit('newNotification', {
          chatId,
          senderName,
          snippet: saved.content.substring(0, 100),
          unreadCount,
        });
      }

      // Persistent notification + FCM push for users not viewing the chat
      if (!isViewingChat) {
        void this.notificationService.send({
          receiverId: userId,
          senderId,
          type: 'CHAT_MESSAGE',
          title: senderName,
          message: saved.content.substring(0, 200),
          relatedId: chatId,
          link: `/chats/${chatId}`,
        });
      }
    }
  }
}

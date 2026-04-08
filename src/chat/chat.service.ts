import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { MessageType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(private readonly prisma: PrismaService) {}

  async isChatMember(chatId: string, userId: string): Promise<boolean> {
    try {
      const member = await this.prisma.client.chatMember.findUnique({
        where: { chatId_userId: { chatId, userId } },
        select: { chatId: true },
      });
      return member !== null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to check chat membership: ${message}`);
      throw new BadRequestException('Failed to verify chat membership');
    }
  }

  /**
   * Persists a new message and returns it with sender info.
   * NOTE: DB triggers automatically update Chat.lastContent/lastMsgSentAt
   * and ChatMember.unreadCount — do NOT update those here.
   */
  async saveMessage(
    chatId: string,
    senderId: string,
    content: string,
    type: MessageType = 'TEXT',
  ) {
    try {
      return await this.prisma.client.message.create({
        data: {
          chatId,
          senderId,
          content,
          type,
        },
        include: {
          sender: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
            },
          },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to save message: ${message}`);
      throw new BadRequestException('Failed to save message');
    }
  }

  async getChatHistory(chatId: string, skip = 0, take = 50) {
    try {
      return await this.prisma.client.message.findMany({
        where: { chatId, isDeleted: false },
        include: {
          sender: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to fetch chat history: ${message}`);
      throw new BadRequestException('Failed to fetch chat history');
    }
  }

  async getChatMembersForNotification(
    chatId: string,
  ): Promise<{ userId: string; unreadCount: number }[]> {
    try {
      return await this.prisma.client.chatMember.findMany({
        where: { chatId },
        select: { userId: true, unreadCount: true },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get members for chat ${chatId}: ${message}`);
      throw new BadRequestException('Failed to get chat members');
    }
  }

  // ─────────────────────── HTTP API methods ───────────────────────

  /**
   * Returns all chats the user belongs to, with peer members' basic info,
   * sorted by most recent message first.
   */
  async getInbox(userId: string) {
    try {
      return await this.prisma.client.chat.findMany({
        where: { members: { some: { userId } } },
        select: {
          id: true,
          type: true,
          groupName: true,
          groupAvatar: true,
          lastContent: true,
          lastMsgSentAt: true,
          lastSenderName: true,
          lastMsgType: true,
          // Exclude the requesting user so the frontend gets the other participants
          members: {
            where: { userId: { not: userId } },
            select: { userId: true, displayName: true, avatarUrl: true },
          },
        },
        orderBy: { lastMsgSentAt: { sort: 'desc', nulls: 'last' } },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to fetch inbox: ${message}`);
      throw new BadRequestException('Failed to fetch inbox');
    }
  }

  /**
   * Returns paginated messages for a chat.
   * Throws ForbiddenException when the caller is not a member.
   */
  async getMessages(chatId: string, userId: string, skip = 0, take = 20) {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      return await this.getChatHistory(chatId, skip, take);
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to fetch messages for chat ${chatId}: ${message}`,
      );
      throw new BadRequestException('Failed to fetch messages');
    }
  }

  /**
   * Creates a new DM or group chat.
   * For DMs (single participantId), returns the existing chat if one already exists.
   * Uses a transaction to create the Chat and all ChatMember rows atomically.
   */
  async createChat(creatorId: string, participantIds: string[]) {
    try {
      const allIds = [...new Set([creatorId, ...participantIds])];

      if (allIds.length < 2) {
        throw new BadRequestException('Cannot create a chat with yourself');
      }

      const isDm = allIds.length === 2;

      if (isDm) {
        const existing = await this.prisma.client.chat.findFirst({
          where: {
            type: 'DM',
            AND: [
              { members: { some: { userId: allIds[0] } } },
              { members: { some: { userId: allIds[1] } } },
            ],
          },
        });
        if (existing) return existing;
      }

      const users = await this.prisma.client.user.findMany({
        where: { id: { in: allIds } },
        select: { id: true, firstName: true, lastName: true, avatarUrl: true },
      });

      return await this.prisma.client.$transaction(async (tx) => {
        const chat = await tx.chat.create({
          data: { type: isDm ? 'DM' : 'GROUP' },
        });

        await tx.chatMember.createMany({
          data: allIds.map((uid) => {
            const user = users.find((u) => u.id === uid);
            return {
              chatId: chat.id,
              userId: uid,
              displayName: user
                ? `${user.firstName} ${user.lastName}`.trim()
                : 'Unknown',
              avatarUrl: user?.avatarUrl ?? null,
              isAdmin: uid === creatorId,
            };
          }),
        });

        return chat;
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to create chat: ${message}`);
      throw new BadRequestException('Failed to create chat');
    }
  }
}

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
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
   * Also updates Chat last-message fields and increments unreadCount for
   * all members except the sender — all in one transaction.
   */
  async saveMessage(
    chatId: string,
    senderId: string,
    content: string,
    type: MessageType = 'TEXT',
    replyTo?: string,
    mediaUrl?: string,
  ) {
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        const message = await tx.message.create({
          data: {
            chatId,
            senderId,
            content,
            type,
            ...(replyTo ? { replyTo } : {}),
            ...(mediaUrl ? { mediaUrl } : {}),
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

        const senderName = message.sender
          ? `${message.sender.firstName} ${message.sender.lastName}`.trim()
          : 'Unknown';

        await tx.chat.update({
          where: { id: chatId },
          data: {
            lastContent: content,
            lastSenderId: senderId,
            lastSenderName: senderName,
            lastMsgType: type,
            lastMsgSentAt: message.createdAt,
          },
        });

        await tx.chatMember.updateMany({
          where: { chatId, userId: { not: senderId } },
          data: { unreadCount: { increment: 1 } },
        });

        return message;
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
   * sorted by most recent message first. Includes current user's unreadCount.
   */
  async getInbox(userId: string) {
    try {
      const chats = await this.prisma.client.chat.findMany({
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
          members: {
            select: {
              userId: true,
              displayName: true,
              avatarUrl: true,
              isAdmin: true,
              unreadCount: true,
            },
          },
        },
        orderBy: { lastMsgSentAt: { sort: 'desc', nulls: 'last' } },
      });

      return chats.map((chat) => {
        const myMember = chat.members.find((m) => m.userId === userId);
        return {
          ...chat,
          unreadCount: myMember?.unreadCount ?? 0,
          members: chat.members.filter((m) => m.userId !== userId),
        };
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
              avatarUrl: user?.avatarUrl ?? '',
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

  // ─────────────── Phase 2 — additional REST endpoint helpers ───────────────

  /** Returns chat detail with all members' info. Caller must be a member. */
  async getChatDetail(chatId: string, userId: string) {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      const chat = await this.prisma.client.chat.findUnique({
        where: { id: chatId },
        select: {
          id: true,
          type: true,
          groupName: true,
          groupAvatar: true,
          lastContent: true,
          lastMsgSentAt: true,
          lastSenderName: true,
          lastMsgType: true,
          members: {
            select: {
              userId: true,
              displayName: true,
              avatarUrl: true,
              isAdmin: true,
              unreadCount: true,
              joinedAt: true,
            },
          },
        },
      });

      if (!chat) throw new NotFoundException('Chat not found');
      return chat;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      if (error instanceof NotFoundException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get chat detail: ${message}`);
      throw new BadRequestException('Failed to get chat detail');
    }
  }

  /**
   * Adds a user to a group chat. Only admins may add members.
   * The new member's displayName and avatarUrl are read from their User record.
   */
  async addMember(chatId: string, adminId: string, targetUserId: string) {
    try {
      const adminMember = await this.prisma.client.chatMember.findUnique({
        where: { chatId_userId: { chatId, userId: adminId } },
        select: { isAdmin: true },
      });
      if (!adminMember) throw new ForbiddenException('Access denied');
      if (!adminMember.isAdmin)
        throw new ForbiddenException('Only admins can add members');

      const alreadyMember = await this.isChatMember(chatId, targetUserId);
      if (alreadyMember)
        throw new BadRequestException('User is already a member of this chat');

      const user = await this.prisma.client.user.findUnique({
        where: { id: targetUserId },
        select: { firstName: true, lastName: true, avatarUrl: true },
      });
      if (!user) throw new NotFoundException('User not found');

      return await this.prisma.client.chatMember.create({
        data: {
          chatId,
          userId: targetUserId,
          displayName: `${user.firstName} ${user.lastName}`.trim(),
          avatarUrl: user.avatarUrl ?? '',
          isAdmin: false,
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to add member: ${message}`);
      throw new BadRequestException('Failed to add member');
    }
  }

  /**
   * Removes a member from a group chat.
   * Admins can remove anyone; a member can remove only themselves (leave).
   */
  async removeMember(
    chatId: string,
    requesterId: string,
    targetUserId: string,
  ) {
    try {
      const requesterMember = await this.prisma.client.chatMember.findUnique({
        where: { chatId_userId: { chatId, userId: requesterId } },
        select: { isAdmin: true },
      });
      if (!requesterMember) throw new ForbiddenException('Access denied');

      if (!requesterMember.isAdmin && requesterId !== targetUserId) {
        throw new ForbiddenException('Only admins can remove other members');
      }

      await this.prisma.client.chatMember.delete({
        where: { chatId_userId: { chatId, userId: targetUserId } },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof BadRequestException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to remove member: ${message}`);
      throw new BadRequestException('Failed to remove member');
    }
  }

  /** Updates group name / avatar. Only admins may do this. */
  async updateChat(
    chatId: string,
    adminId: string,
    data: { groupName?: string; groupAvatar?: string },
  ) {
    try {
      const adminMember = await this.prisma.client.chatMember.findUnique({
        where: { chatId_userId: { chatId, userId: adminId } },
        select: { isAdmin: true },
      });
      if (!adminMember) throw new ForbiddenException('Access denied');
      if (!adminMember.isAdmin)
        throw new ForbiddenException('Only admins can update the chat');

      return await this.prisma.client.chat.update({
        where: { id: chatId },
        data,
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof BadRequestException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to update chat: ${message}`);
      throw new BadRequestException('Failed to update chat');
    }
  }

  /**
   * Soft-deletes a message (sets isDeleted = true).
   * Only the message sender may delete their own message.
   */
  async deleteMessage(chatId: string, messageId: string, userId: string) {
    try {
      const msg = await this.prisma.client.message.findUnique({
        where: { id: messageId },
        select: { senderId: true, chatId: true },
      });
      if (!msg) throw new NotFoundException('Message not found');
      if (msg.chatId !== chatId)
        throw new ForbiddenException('Message does not belong to this chat');
      if (msg.senderId !== userId)
        throw new ForbiddenException("Cannot delete another user's message");

      return await this.prisma.client.message.update({
        where: { id: messageId },
        data: { isDeleted: true, deletedAt: new Date() },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to delete message: ${message}`);
      throw new BadRequestException('Failed to delete message');
    }
  }

  /** Resets the caller's unreadCount for a chat to 0. */
  async markRead(chatId: string, userId: string) {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      await this.prisma.client.chatMember.update({
        where: { chatId_userId: { chatId, userId } },
        data: { unreadCount: 0 },
      });
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to mark chat as read: ${message}`);
      throw new BadRequestException('Failed to mark chat as read');
    }
  }
}

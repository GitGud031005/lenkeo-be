import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { MessageType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// ── Shared response shape helpers ─────────────────────────────────────────
type MemberShape = {
  userId: string;
  displayName: string;
  avatarUrl: string;
  isAdmin: boolean;
  joinedAt?: string;
};
type LastMessageShape = {
  senderId: string;
  senderName: string;
  content: string;
  type: string;
  sentAt: string;
};
type FriendshipShape = {
  requesterId: string;
  receiverId: string;
  chatId?: string;
  status: string;
  mutualFriends: number;
  createdAt: string;
  updatedAt: string;
};
type DmChatShape = {
  id: string;
  type: 'DM';
  participants: MemberShape[];
  lastMessage?: LastMessageShape;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
  friendship: FriendshipShape | null;
};
type GroupChatShape = {
  id: string;
  type: 'GROUP';
  groupName?: string;
  groupAvatar?: string;
  members: MemberShape[];
  lastMessage?: LastMessageShape;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
};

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

  /** Returns chat detail shaped as DmChatShape | GroupChatShape. Caller must be a member. */
  async getChatDetail(
    chatId: string,
    userId: string,
  ): Promise<DmChatShape | GroupChatShape> {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      const chat = await this.prisma.client.chat.findUnique({
        where: { id: chatId },
        include: {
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

      const myMember = chat.members.find((m) => m.userId === userId);
      const unreadCount = myMember?.unreadCount ?? 0;
      const lastMessage = this.mapLastMessage(chat);
      const members: MemberShape[] = chat.members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        isAdmin: m.isAdmin,
        joinedAt: m.joinedAt.toISOString(),
      }));
      const base = {
        id: chat.id,
        lastMessage,
        unreadCount,
        createdAt: chat.createdAt.toISOString(),
        updatedAt: chat.updatedAt.toISOString(),
      };

      if (chat.type === 'DM') {
        const peerId = chat.members.find((m) => m.userId !== userId)?.userId;
        let friendship: FriendshipShape | null = null;
        if (peerId) {
          const raw = await this.prisma.client.friendship.findFirst({
            where: {
              OR: [
                { requesterId: userId, receiverId: peerId },
                { requesterId: peerId, receiverId: userId },
              ],
            },
          });
          if (raw) {
            const mutualFriends = await this.getMutualFriendCount(
              userId,
              peerId,
            );
            friendship = {
              requesterId: raw.requesterId,
              receiverId: raw.receiverId,
              chatId: raw.chatId ?? undefined,
              status: raw.status,
              mutualFriends,
              createdAt: raw.createdAt.toISOString(),
              updatedAt: raw.updatedAt.toISOString(),
            };
          }
        }
        return { ...base, type: 'DM', participants: members, friendship };
      }

      return {
        ...base,
        type: 'GROUP',
        groupName: chat.groupName ?? undefined,
        groupAvatar: chat.groupAvatar ?? undefined,
        members,
      };
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      )
        throw error;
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

  /**
   * Finds or creates a DM chat between the caller and the target user.
   * If no Friendship record exists, a PENDING one is created with the chatId linked.
   * If one already exists, its chatId is linked if not already set.
   */
  async openDM(
    requesterId: string,
    targetUserId: string,
  ): Promise<{ chatId: string }> {
    if (requesterId === targetUserId) {
      throw new BadRequestException('Cannot open a DM with yourself');
    }

    try {
      const chat = await this.createChat(requesterId, [targetUserId]);

      // Ensure a friendship record exists and chatId is linked
      await this.ensureFriendshipLinked(
        requesterId,
        targetUserId,
        chat.id,
      ).catch((err: unknown) => {
        this.logger.warn(
          `Failed to link DM chat to friendship: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

      return { chatId: chat.id };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to open DM: ${message}`);
      throw new BadRequestException('Failed to open DM');
    }
  }

  // ─────────────── Private helpers ───────────────────────────────────────────

  private async buildDmShapes(
    userId: string,
    friendships: Array<{
      requesterId: string;
      receiverId: string;
      chatId: string | null;
      status: string;
      createdAt: Date;
      updatedAt: Date;
    }>,
  ): Promise<DmChatShape[]> {
    if (friendships.length === 0) return [];

    const chatIds = friendships.map((f) => f.chatId!);
    const peerIds = friendships.map((f) =>
      f.requesterId === userId ? f.receiverId : f.requesterId,
    );

    const [chats, userFriendIds, peerFriendships] = await Promise.all([
      this.prisma.client.chat.findMany({
        where: { id: { in: chatIds } },
        include: {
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
        orderBy: { lastMsgSentAt: { sort: 'desc', nulls: 'last' } },
      }),
      this.getAcceptedFriendIds(userId),
      this.prisma.client.friendship.findMany({
        where: {
          OR: [
            { requesterId: { in: peerIds }, status: 'ACCEPTED' },
            { receiverId: { in: peerIds }, status: 'ACCEPTED' },
          ],
        },
        select: { requesterId: true, receiverId: true },
      }),
    ]);

    const peerSet = new Set(peerIds);
    const peerFriendMap = new Map<string, Set<string>>();
    for (const f of peerFriendships) {
      if (peerSet.has(f.requesterId)) {
        if (!peerFriendMap.has(f.requesterId))
          peerFriendMap.set(f.requesterId, new Set());
        peerFriendMap.get(f.requesterId)!.add(f.receiverId);
      }
      if (peerSet.has(f.receiverId)) {
        if (!peerFriendMap.has(f.receiverId))
          peerFriendMap.set(f.receiverId, new Set());
        peerFriendMap.get(f.receiverId)!.add(f.requesterId);
      }
    }

    const userFriendSet = new Set(userFriendIds);
    const chatMap = new Map(chats.map((c) => [c.id, c]));

    const results: DmChatShape[] = [];
    for (const friendship of friendships) {
      const chat = chatMap.get(friendship.chatId!);
      if (!chat) continue;

      const peerId =
        friendship.requesterId === userId
          ? friendship.receiverId
          : friendship.requesterId;
      const peerFriendIds = peerFriendMap.get(peerId) ?? new Set<string>();
      const mutualFriends = [...userFriendSet].filter((id) =>
        peerFriendIds.has(id),
      ).length;

      const myMember = chat.members.find((m) => m.userId === userId);
      results.push({
        id: chat.id,
        type: 'DM',
        participants: chat.members.map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
          avatarUrl: m.avatarUrl,
          isAdmin: m.isAdmin,
          joinedAt: m.joinedAt.toISOString(),
        })),
        lastMessage: this.mapLastMessage(chat),
        unreadCount: myMember?.unreadCount ?? 0,
        createdAt: chat.createdAt.toISOString(),
        updatedAt: chat.updatedAt.toISOString(),
        friendship: {
          requesterId: friendship.requesterId,
          receiverId: friendship.receiverId,
          chatId: friendship.chatId ?? undefined,
          status: friendship.status,
          mutualFriends,
          createdAt: friendship.createdAt.toISOString(),
          updatedAt: friendship.updatedAt.toISOString(),
        },
      });
    }
    return results;
  }

  private mapLastMessage(chat: {
    lastContent?: string | null;
    lastSenderId?: string | null;
    lastSenderName?: string | null;
    lastMsgType?: MessageType | null;
    lastMsgSentAt?: Date | null;
  }): LastMessageShape | undefined {
    if (!chat.lastContent || !chat.lastMsgSentAt) return undefined;
    return {
      senderId: chat.lastSenderId ?? '',
      senderName: chat.lastSenderName ?? '',
      content: chat.lastContent,
      type: chat.lastMsgType ?? 'TEXT',
      sentAt: chat.lastMsgSentAt.toISOString(),
    };
  }

  private async getAcceptedFriendIds(userId: string): Promise<string[]> {
    const friendships = await this.prisma.client.friendship.findMany({
      where: {
        OR: [
          { requesterId: userId, status: 'ACCEPTED' },
          { receiverId: userId, status: 'ACCEPTED' },
        ],
      },
      select: { requesterId: true, receiverId: true },
    });
    return friendships.map((f) =>
      f.requesterId === userId ? f.receiverId : f.requesterId,
    );
  }

  private async getMutualFriendCount(
    userId1: string,
    userId2: string,
  ): Promise<number> {
    const [ids1, ids2] = await Promise.all([
      this.getAcceptedFriendIds(userId1),
      this.getAcceptedFriendIds(userId2),
    ]);
    const set2 = new Set(ids2);
    return ids1.filter((id) => set2.has(id)).length;
  }

  private async ensureFriendshipLinked(
    requesterId: string,
    targetUserId: string,
    chatId: string,
  ): Promise<void> {
    const existing = await this.prisma.client.friendship.findFirst({
      where: {
        OR: [
          { requesterId, receiverId: targetUserId },
          { requesterId: targetUserId, receiverId: requesterId },
        ],
      },
    });

    if (existing) {
      if (!existing.chatId) {
        await this.prisma.client.friendship.update({
          where: {
            requesterId_receiverId: {
              requesterId: existing.requesterId,
              receiverId: existing.receiverId,
            },
          },
          data: { chatId },
        });
      }
    } else {
      await this.prisma.client.friendship.create({
        data: {
          requesterId,
          receiverId: targetUserId,
          chatId,
          status: 'PENDING',
        },
      });
    }
  }

  // ─────────────── New endpoint implementations ──────────────────────────────

  /** Returns DM chats linked to an ACCEPTED friendship for the caller. */
  async getFriendChats(userId: string): Promise<DmChatShape[]> {
    try {
      const friendships = await this.prisma.client.friendship.findMany({
        where: {
          OR: [{ requesterId: userId }, { receiverId: userId }],
          status: 'ACCEPTED',
          chatId: { not: null },
        },
        select: {
          requesterId: true,
          receiverId: true,
          chatId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      return this.buildDmShapes(userId, friendships);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get friend chats: ${message}`);
      throw new BadRequestException('Failed to get friend chats');
    }
  }

  /** Returns GROUP chats the caller belongs to. */
  async getGroupChats(userId: string): Promise<GroupChatShape[]> {
    try {
      const chats = await this.prisma.client.chat.findMany({
        where: {
          type: 'GROUP',
          members: { some: { userId } },
        },
        include: {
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
        orderBy: { lastMsgSentAt: { sort: 'desc', nulls: 'last' } },
      });

      return chats.map((chat) => {
        const myMember = chat.members.find((m) => m.userId === userId);
        return {
          id: chat.id,
          type: 'GROUP' as const,
          groupName: chat.groupName ?? undefined,
          groupAvatar: chat.groupAvatar ?? undefined,
          members: chat.members.map((m) => ({
            userId: m.userId,
            displayName: m.displayName,
            avatarUrl: m.avatarUrl,
            isAdmin: m.isAdmin,
            joinedAt: m.joinedAt.toISOString(),
          })),
          lastMessage: this.mapLastMessage(chat),
          unreadCount: myMember?.unreadCount ?? 0,
          createdAt: chat.createdAt.toISOString(),
          updatedAt: chat.updatedAt.toISOString(),
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get group chats: ${message}`);
      throw new BadRequestException('Failed to get group chats');
    }
  }

  /**
   * Returns DM chats linked to a PENDING friendship (stranger DMs).
   * These are DM chats where the friendship exists but is not yet ACCEPTED.
   */
  async getStrangerChats(userId: string): Promise<DmChatShape[]> {
    try {
      const pendingFriendships = await this.prisma.client.friendship.findMany({
        where: {
          OR: [{ requesterId: userId }, { receiverId: userId }],
          status: 'PENDING',
          chatId: { not: null },
        },
        select: {
          requesterId: true,
          receiverId: true,
          chatId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      return this.buildDmShapes(userId, pendingFriendships);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get stranger chats: ${message}`);
      throw new BadRequestException('Failed to get stranger chats');
    }
  }

  /**
   * Returns cursor-paginated messages for a chat with readBy arrays.
   * Returns { messages, nextCursor } where nextCursor is the last message ID
   * or null when there are no more pages.
   */
  async getMessagesCursor(
    chatId: string,
    userId: string,
    cursor?: string,
    limit = 30,
  ) {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      // Resolve cursor to a createdAt timestamp for efficient range query
      let cursorCreatedAt: Date | undefined;
      if (cursor) {
        const cursorMsg = await this.prisma.client.message.findUnique({
          where: { id: cursor },
          select: { createdAt: true },
        });
        if (cursorMsg) cursorCreatedAt = cursorMsg.createdAt;
      }

      const messages = await this.prisma.client.message.findMany({
        where: {
          chatId,
          isDeleted: false,
          ...(cursorCreatedAt ? { createdAt: { lt: cursorCreatedAt } } : {}),
        },
        include: {
          readReceipts: { select: { userId: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: limit + 1,
      });

      const hasMore = messages.length > limit;
      const page = hasMore ? messages.slice(0, limit) : messages;
      const nextCursor = hasMore ? page[page.length - 1].id : null;

      return {
        messages: page.map((m) => ({
          id: m.id,
          chatId: m.chatId,
          senderId: m.senderId,
          content: m.content,
          mediaUrl: m.mediaUrl ?? undefined,
          type: m.type,
          status: m.status,
          readBy: m.readReceipts.map((r) => r.userId),
          replyTo: m.replyTo ?? undefined,
          isDeleted: m.isDeleted,
          deletedAt: m.deletedAt?.toISOString() ?? undefined,
          createdAt: m.createdAt.toISOString(),
        })),
        nextCursor,
      };
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to get messages for chat ${chatId}: ${message}`,
      );
      throw new BadRequestException('Failed to get messages');
    }
  }

  /**
   * Sends a message via REST (mirrors WebSocket send).
   * Caller must be a member of the chat.
   * Returns the shaped Message object (readBy is empty on a newly sent message).
   */
  async sendMessageRest(
    chatId: string,
    userId: string,
    content: string,
    type: MessageType = 'TEXT',
    mediaUrl?: string,
    replyTo?: string,
  ) {
    try {
      const isMember = await this.isChatMember(chatId, userId);
      if (!isMember) throw new ForbiddenException('Access denied to this chat');

      const msg = await this.saveMessage(
        chatId,
        userId,
        content,
        type,
        replyTo,
        mediaUrl,
      );

      return {
        id: msg.id,
        chatId: msg.chatId,
        senderId: msg.senderId,
        content: msg.content,
        mediaUrl: msg.mediaUrl ?? undefined,
        type: msg.type,
        status: msg.status,
        readBy: [] as string[],
        replyTo: msg.replyTo ?? undefined,
        isDeleted: msg.isDeleted,
        deletedAt: msg.deletedAt?.toISOString() ?? undefined,
        createdAt: msg.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to send message to chat ${chatId}: ${message}`);
      throw new BadRequestException('Failed to send message');
    }
  }

  /**
   * Accepts a DM from a stranger by upgrading the friendship to ACCEPTED.
   * Caller must be a member of the DM chat.
   */
  async acceptStranger(chatId: string, userId: string): Promise<void> {
    try {
      const chat = await this.prisma.client.chat.findUnique({
        where: { id: chatId },
        include: { members: { select: { userId: true } } },
      });
      if (!chat) throw new NotFoundException('Chat not found');
      if (chat.type !== 'DM')
        throw new BadRequestException('Can only accept DM chats');

      const isMember = chat.members.some((m) => m.userId === userId);
      if (!isMember) throw new ForbiddenException('Access denied');

      const peerId = chat.members.find((m) => m.userId !== userId)?.userId;
      if (!peerId) throw new BadRequestException('Invalid DM chat');

      const existing = await this.prisma.client.friendship.findFirst({
        where: {
          OR: [
            { requesterId: peerId, receiverId: userId },
            { requesterId: userId, receiverId: peerId },
          ],
        },
      });

      if (existing) {
        await this.prisma.client.friendship.update({
          where: {
            requesterId_receiverId: {
              requesterId: existing.requesterId,
              receiverId: existing.receiverId,
            },
          },
          data: { status: 'ACCEPTED', chatId },
        });
      } else {
        await this.prisma.client.friendship.create({
          data: {
            requesterId: peerId,
            receiverId: userId,
            status: 'ACCEPTED',
            chatId,
          },
        });
      }
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to accept stranger chat ${chatId}: ${message}`);
      throw new BadRequestException('Failed to accept chat');
    }
  }

  /**
   * Rejects a DM from a stranger by deleting the chat.
   * The Friendship.chatId is set to null automatically via onDelete: SetNull.
   * Caller must be a member of the DM chat.
   */
  async rejectStranger(chatId: string, userId: string): Promise<void> {
    try {
      const chat = await this.prisma.client.chat.findUnique({
        where: { id: chatId },
        select: { type: true, members: { select: { userId: true } } },
      });
      if (!chat) throw new NotFoundException('Chat not found');
      if (chat.type !== 'DM')
        throw new BadRequestException('Can only reject DM chats');

      const isMember = chat.members.some((m) => m.userId === userId);
      if (!isMember) throw new ForbiddenException('Access denied');

      // Cascade deletes ChatMember and Message rows; Friendship.chatId → null via SetNull
      await this.prisma.client.chat.delete({ where: { id: chatId } });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to reject chat ${chatId}: ${message}`);
      throw new BadRequestException('Failed to reject chat');
    }
  }

  /**
   * Creates a GROUP chat with the given name, optional avatar, and initial members.
   * The creator is always added as admin.
   */
  async createGroup(
    creatorId: string,
    groupName: string,
    groupAvatar: string | undefined,
    memberIds: string[],
  ): Promise<GroupChatShape> {
    try {
      const allIds = [...new Set([creatorId, ...memberIds])];
      if (allIds.length < 2)
        throw new BadRequestException('A group must have at least 2 members');

      const users = await this.prisma.client.user.findMany({
        where: { id: { in: allIds } },
        select: { id: true, firstName: true, lastName: true, avatarUrl: true },
      });
      if (users.length < allIds.length)
        throw new BadRequestException('One or more users not found');

      const chat = await this.prisma.client.$transaction(async (tx) => {
        const created = await tx.chat.create({
          data: {
            type: 'GROUP',
            groupName,
            ...(groupAvatar ? { groupAvatar } : {}),
          },
        });
        await tx.chatMember.createMany({
          data: allIds.map((uid) => {
            const user = users.find((u) => u.id === uid);
            return {
              chatId: created.id,
              userId: uid,
              displayName: user
                ? `${user.firstName} ${user.lastName}`.trim()
                : 'Unknown',
              avatarUrl: user?.avatarUrl ?? '',
              isAdmin: uid === creatorId,
            };
          }),
        });
        return created;
      });

      const members = await this.prisma.client.chatMember.findMany({
        where: { chatId: chat.id },
        select: {
          userId: true,
          displayName: true,
          avatarUrl: true,
          isAdmin: true,
          joinedAt: true,
        },
      });

      return {
        id: chat.id,
        type: 'GROUP',
        groupName: chat.groupName ?? undefined,
        groupAvatar: chat.groupAvatar ?? undefined,
        members: members.map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
          avatarUrl: m.avatarUrl,
          isAdmin: m.isAdmin,
          joinedAt: m.joinedAt.toISOString(),
        })),
        lastMessage: undefined,
        unreadCount: 0,
        createdAt: chat.createdAt.toISOString(),
        updatedAt: chat.updatedAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to create group: ${message}`);
      throw new BadRequestException('Failed to create group');
    }
  }
}

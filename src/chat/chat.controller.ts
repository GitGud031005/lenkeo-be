import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { CurrentUser } from '../auth/decorators';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import {
  AddMemberDto,
  CreateChatDto,
  CreateGroupDto,
  CreateMessageDto,
  GetMessagesQueryDto,
  OpenDmDto,
  UpdateChatDto,
} from './dto';

@Controller('chats')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  /**
   * GET /chats
   * Returns the authenticated user's inbox sorted by most recent message.
   */
  @Get()
  getInbox(@CurrentUser() user: User) {
    return this.chatService.getInbox(user.id);
  }

  /**
   * GET /chats/friends
   * Returns DM chats linked to an ACCEPTED friendship (friend chat list).
   * Must be defined before GET :chatId to prevent NestJS route shadowing.
   */
  @Get('friends')
  getFriendChats(@CurrentUser() user: User) {
    return this.chatService.getFriendChats(user.id);
  }

  /**
   * GET /chats/groups
   * Returns GROUP chats the caller belongs to.
   */
  @Get('groups')
  getGroupChats(@CurrentUser() user: User) {
    return this.chatService.getGroupChats(user.id);
  }

  /**
   * GET /chats/strangers
   * Returns DM chats linked to a PENDING friendship (stranger/request list).
   */
  @Get('strangers')
  getStrangerChats(@CurrentUser() user: User) {
    return this.chatService.getStrangerChats(user.id);
  }

  /**
   * GET /chats/:chatId
   * Returns chat detail shaped as DmChatWithFriendship | GroupChat.
   * Responds with 403 if the caller is not a member.
   */
  @Get(':chatId')
  getChatDetail(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @CurrentUser() user: User,
  ) {
    return this.chatService.getChatDetail(chatId, user.id);
  }

  /**
   * GET /chats/:chatId/messages?cursor=&limit=
   * Returns cursor-paginated messages with readBy arrays.
   * Response: { messages: Message[], nextCursor: string | null }
   */
  @Get(':chatId/messages')
  getMessages(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Query() query: GetMessagesQueryDto,
    @CurrentUser() user: User,
  ) {
    return this.chatService.getMessagesCursor(
      chatId,
      user.id,
      query.cursor,
      query.limit,
    );
  }

  /**
   * POST /chats
   * Creates a new chat room (DM or group).
   * Returns the existing chat if a DM already exists between the two users.
   */
  @Post()
  createChat(@Body() dto: CreateChatDto, @CurrentUser() user: User) {
    return this.chatService.createChat(user.id, dto.participantIds);
  }

  /**
   * POST /chats/dm
   * Finds or creates a DM chat with the target user.
   * Also creates a PENDING friendship if none exists.
   * Returns { chatId }.
   */
  @Post('dm')
  openDM(@Body() dto: OpenDmDto, @CurrentUser() user: User) {
    return this.chatService.openDM(user.id, dto.userId);
  }

  /**
   * POST /chats/groups
   * Creates a new GROUP chat with the given name and member list.
   * Must be defined before POST :chatId/... routes to prevent NestJS route shadowing.
   */
  @Post('groups')
  createGroup(@Body() dto: CreateGroupDto, @CurrentUser() user: User) {
    return this.chatService.createGroup(
      user.id,
      dto.groupName,
      dto.groupAvatar,
      dto.memberIds,
    );
  }

  /**
   * POST /chats/:chatId/members
   * Adds a user to a group chat. Caller must be an admin.
   * Emits 'chat:memberAdded' to the room.
   */
  @Post(':chatId/members')
  async addMember(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Body() dto: AddMemberDto,
    @CurrentUser() user: User,
  ) {
    const member = await this.chatService.addMember(
      chatId,
      user.id,
      dto.userId,
    );
    this.chatGateway.emitToChat(chatId, 'chat:memberAdded', member);
    return member;
  }

  /**
   * POST /chats/:chatId/messages
   * Sends a message via REST (fallback for clients without WebSocket).
   * Emits 'message:new' to the chat room.
   */
  @Post(':chatId/messages')
  async sendMessage(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Body() dto: CreateMessageDto,
    @CurrentUser() user: User,
  ) {
    const msg = await this.chatService.sendMessageRest(
      chatId,
      user.id,
      dto.content,
      dto.type ?? 'TEXT',
      dto.mediaUrl,
      dto.replyTo,
    );
    this.chatGateway.emitToChat(chatId, 'message:new', msg);
    return msg;
  }

  /**
   * POST /chats/:chatId/accept
   * Accepts a DM from a stranger (upgrades PENDING friendship to ACCEPTED).
   */
  @Post(':chatId/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  acceptStranger(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @CurrentUser() user: User,
  ) {
    return this.chatService.acceptStranger(chatId, user.id);
  }

  /**
   * POST /chats/:chatId/read
   * Resets the caller's unreadCount for this chat to 0.
   */
  @Post(':chatId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  markRead(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @CurrentUser() user: User,
  ) {
    return this.chatService.markRead(chatId, user.id);
  }

  /**
   * DELETE /chats/:chatId/members/:userId
   * Removes a member from a group chat.
   * Admins can remove anyone; members can only remove themselves (leave).
   * Emits 'chat:memberRemoved' to the room.
   */
  @Delete(':chatId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @CurrentUser() user: User,
  ) {
    await this.chatService.removeMember(chatId, user.id, targetUserId);
    this.chatGateway.emitToChat(chatId, 'chat:memberRemoved', {
      userId: targetUserId,
    });
  }

  /**
   * DELETE /chats/:chatId/messages/:messageId
   * Soft-deletes a message (isDeleted = true). Caller must be the message sender.
   * Emits 'message:deleted' to the room.
   */
  @Delete(':chatId/messages/:messageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMessage(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @CurrentUser() user: User,
  ) {
    await this.chatService.deleteMessage(chatId, messageId, user.id);
    this.chatGateway.emitToChat(chatId, 'message:deleted', { messageId });
  }

  /**
   * DELETE /chats/:chatId/reject
   * Rejects a DM from a stranger by deleting the chat entirely.
   */
  @Delete(':chatId/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  rejectStranger(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @CurrentUser() user: User,
  ) {
    return this.chatService.rejectStranger(chatId, user.id);
  }

  /**
   * PATCH /chats/:chatId
   * Updates group name / avatar. Caller must be an admin.
   * Emits 'chat:updated' to the room.
   */
  @Patch(':chatId')
  async updateChat(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Body() dto: UpdateChatDto,
    @CurrentUser() user: User,
  ) {
    const updated = await this.chatService.updateChat(chatId, user.id, dto);
    this.chatGateway.emitToChat(chatId, 'chat:updated', updated);
    return updated;
  }
}

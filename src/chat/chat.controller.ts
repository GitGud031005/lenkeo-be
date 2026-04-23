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
  PaginationQueryDto,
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
   * GET /chats/:chatId
   * Returns chat detail with all member info.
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
   * GET /chats/:chatId/messages
   * Returns paginated messages for a chat room.
   * Responds with 403 if the caller is not a member.
   */
  @Get(':chatId/messages')
  getMessages(
    @Param('chatId', ParseUUIDPipe) chatId: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: User,
  ) {
    return this.chatService.getMessages(
      chatId,
      user.id,
      query.skip ?? 0,
      query.take ?? 20,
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
}

import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { CurrentUser } from '../auth/decorators';
import { ChatService } from './chat.service';
import { CreateChatDto, PaginationQueryDto } from './dto';

@Controller('chats')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  /**
   * GET /chats
   * Returns the authenticated user's inbox sorted by most recent message.
   */
  @Get()
  getInbox(@CurrentUser() user: User) {
    return this.chatService.getInbox(user.id);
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
}

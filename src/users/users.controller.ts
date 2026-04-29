import {
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Param,
  ParseUUIDPipe,
  Post,
  Body,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { UsersService } from './users.service';
import { CreateQuoteDto } from './dto/create-quote.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { AdminGuard } from '../auth/guards';
import { CurrentUser } from '../auth/decorators';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /** Admin only — list all users. */
  @Get()
  @UseGuards(AdminGuard)
  findAll() {
    return this.usersService.findAll();
  }

  /** Admin or the user themselves — view a profile. */
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    if (!user.isAdmin && user.id !== id) throw new ForbiddenException();
    return this.usersService.findOne(id);
  }

  /** Admin or the user themselves — update own profile. */
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() user: User,
  ) {
    if (!user.isAdmin && user.id !== id) throw new ForbiddenException();
    return this.usersService.update(id, updateUserDto);
  }

  /** Any authenticated user — view a public profile. */
  @Get(':id/profile')
  getProfile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    return this.usersService.getProfile(user.id, id);
  }

  /** Any authenticated user — list quotes on a profile wall. */
  @Get(':id/quotes')
  getQuotes(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getQuotes(id);
  }

  /** Any authenticated user — post a quote on a profile wall. */
  @Post(':id/quotes')
  addQuote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateQuoteDto,
    @CurrentUser() user: User,
  ) {
    return this.usersService.addQuote(user.id, id, dto.content);
  }

  /** Quote author, profile owner, or admin — delete a quote. */
  @Delete(':id/quotes/:quoteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteQuote(
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @CurrentUser() user: User,
  ) {
    return this.usersService.deleteQuote(user.id, quoteId, user.isAdmin);
  }
}

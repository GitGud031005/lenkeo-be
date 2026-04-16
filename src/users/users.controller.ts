import {
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto';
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
  findOne(@Param('id') id: string, @CurrentUser() user: User) {
    if (!user.isAdmin && user.id !== id) throw new ForbiddenException();
    return this.usersService.findOne(id);
  }

  /** Admin or the user themselves — update own profile. */
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() user: User,
  ) {
    if (!user.isAdmin && user.id !== id) throw new ForbiddenException();
    return this.usersService.update(id, updateUserDto);
  }
}

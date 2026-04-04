import { Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class UsersService {
  // Tiêm PrismaService vào đây thông qua constructor
  constructor(private readonly prisma: PrismaService) {}

  async create(createUserDto: CreateUserDto) {
    return this.prisma.client.user.create({
      data: {
        phone: createUserDto.phone ?? null,
        email: createUserDto.email ?? null,
        name: createUserDto.name ?? null,
        avatar: createUserDto.avatar ?? null,
      },
    });
  }

  async findAll() {
    return this.prisma.client.user.findMany();
  }

  async findOne(id: string) {
    return this.prisma.client.user.findUnique({
      where: { id },
    });
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    return this.prisma.client.user.update({
      where: { id },
      data: updateUserDto,
    });
  }

  async remove(id: string) {
    return this.prisma.client.user.delete({
      where: { id },
    });
  }

  async findByEmail(email: string) {
    return this.prisma.client.user.findUnique({ where: { email } });
  }

  async findByGoogleId(googleId: string) {
    return this.prisma.client.user.findUnique({ where: { googleId } });
  }

  async upsertFromGoogle(data: {
    googleId: string;
    email: string | null;
    name: string;
    avatar: string | null;
  }) {
    return this.prisma.client.user.upsert({
      where: { googleId: data.googleId },
      create: {
        googleId: data.googleId,
        email: data.email,
        name: data.name,
        avatar: data.avatar,
      },
      update: {
        email: data.email,
        name: data.name,
        avatar: data.avatar,
      },
    });
  }

  async saveRefreshToken(userId: string, hashedToken: string | null) {
    return this.prisma.client.user.update({
      where: { id: userId },
      data: { refreshToken: hashedToken },
    });
  }

  async validateRefreshToken(userId: string, token: string) {
    const user = await this.prisma.client.user.findUnique({
      where: { id: userId },
    });
    if (!user?.refreshToken) throw new UnauthorizedException();
    const isValid = await bcrypt.compare(token, user.refreshToken);
    if (!isValid) throw new UnauthorizedException();
    return user;
  }

  async createWithPassword(data: {
    email: string;
    password: string;
    name?: string | null;
  }) {
    const hashed = await bcrypt.hash(data.password, 10);
    return this.prisma.client.user.create({
      data: { email: data.email, password: hashed, name: data.name ?? null },
    });
  }
}

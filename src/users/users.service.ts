import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import ms from 'ms';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async create(createUserDto: CreateUserDto) {
    return this.prisma.client.user.create({
      data: {
        email: createUserDto.email,
        firstName: createUserDto.firstName,
        lastName: createUserDto.lastName,
        phoneNo: createUserDto.phoneNo ?? null,
        avatarUrl: createUserDto.avatarUrl ?? null,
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
    email: string;
    firstName: string;
    lastName: string;
    avatarUrl: string | null;
  }) {
    return this.prisma.client.user.upsert({
      where: { googleId: data.googleId },
      create: {
        googleId: data.googleId,
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        avatarUrl: data.avatarUrl,
      },
      update: {
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        avatarUrl: data.avatarUrl,
      },
    });
  }

  async saveRefreshToken(
    userId: string,
    hashedToken: string,
    deviceInfo: string,
  ) {
    // Upsert: one token per device — replace if the same device logs in again
    return this.prisma.client.refreshToken.upsert({
      where: { userId_deviceInfo: { userId, deviceInfo } },
      create: {
        userId,
        tokenHash: hashedToken,
        deviceInfo,
        expiresAt: new Date(
          Date.now() + ms(this.config.jwtRefreshExpiry as ms.StringValue),
        ),
      },
      update: {
        tokenHash: hashedToken,
        lastActive: new Date(),
        expiresAt: new Date(
          Date.now() + ms(this.config.jwtRefreshExpiry as ms.StringValue),
        ),
      },
    });
  }

  async deleteRefreshToken(userId: string, token: string) {
    // Find the matching token row and delete only it (logout this device)
    const rows = await this.prisma.client.refreshToken.findMany({
      where: { userId },
    });
    for (const row of rows) {
      if (await bcrypt.compare(token, row.tokenHash)) {
        await this.prisma.client.refreshToken.delete({ where: { id: row.id } });
        return;
      }
    }
  }

  async deleteAllRefreshTokens(userId: string) {
    await this.prisma.client.refreshToken.deleteMany({ where: { userId } });
  }

  async validateRefreshToken(userId: string, token: string) {
    const rows = await this.prisma.client.refreshToken.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
    });
    if (rows.length === 0) throw new UnauthorizedException();

    for (const row of rows) {
      const isValid = await bcrypt.compare(token, row.tokenHash);
      if (isValid) {
        // Touch lastActive so we can show "last seen" per device
        await this.prisma.client.refreshToken.update({
          where: { id: row.id },
          data: { lastActive: new Date() },
        });
        const user = await this.prisma.client.user.findUnique({
          where: { id: userId },
        });
        if (!user) throw new UnauthorizedException();
        return user;
      }
    }
    throw new UnauthorizedException();
  }

  async createWithPassword(data: {
    email: string;
    password: string;
    firstName: string;
    lastName?: string | null;
  }) {
    const hashed = await bcrypt.hash(data.password, 10);
    return this.prisma.client.user.create({
      data: {
        email: data.email,
        passwordHash: hashed,
        firstName: data.firstName,
        lastName: data.lastName ?? '',
      },
    });
  }
}

import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import ms from 'ms';
import type { User } from '@prisma/client';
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
        phoneNo: createUserDto.phoneNo ?? '',
        avatarUrl: createUserDto.avatarUrl ?? '',
        city: '',
        dob: new Date(),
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

  async saveRefreshToken(
    userId: string,
    hashedToken: string,
    deviceInfo: string,
    ipAddress: string | null,
    location: string | null,
  ) {
    // Upsert: one token per device — replace if the same device logs in again
    return this.prisma.client.refreshToken.upsert({
      where: { userId_deviceInfo: { userId, deviceInfo } },
      create: {
        userId,
        tokenHash: hashedToken,
        deviceInfo,
        ipAddress,
        location,
        expiresAt: new Date(
          Date.now() + ms(this.config.jwtRefreshExpiry as ms.StringValue),
        ),
      },
      update: {
        tokenHash: hashedToken,
        ipAddress,
        location,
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

  async createUser(data: {
    email: string;
    firstName: string;
    lastName: string;
    password?: string;
    googleId?: string;
    avatarUrl: string;
    hobbies: string[];
    city: string;
    favoriteDistricts: string[];
    dob: string;
    phoneNo: string;
    description?: string;
  }): Promise<User> {
    const passwordHash = data.password
      ? await bcrypt.hash(data.password, 10)
      : null;

    const user = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: data.email,
          firstName: data.firstName,
          lastName: data.lastName,
          passwordHash: passwordHash,
          googleId: data.googleId ?? null,
          avatarUrl: data.avatarUrl ?? '',
          city: data.city,
          favoriteDistricts: data.favoriteDistricts,
          dob: new Date(data.dob),
          phoneNo: data.phoneNo,
          description: data.description ?? '',
        },
      });

      await Promise.all([
        tx.userStat.create({ data: { userId: created.id } }),
        tx.userSetting.create({ data: { userId: created.id } }),
        tx.userNotificationSetting.create({ data: { userId: created.id } }),
        ...(data.hobbies?.length
          ? [
              tx.userHobby.createMany({
                data: data.hobbies.map((hobbyName) => ({
                  userId: created.id,
                  hobbyName,
                })),
                skipDuplicates: true,
              }),
            ]
          : []),
      ]);

      return created;
    });

    return user;
  }
}

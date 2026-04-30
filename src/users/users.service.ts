import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import ms from 'ms';
import type { User } from '@prisma/client';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { UpdateUserDto } from './dto';
import { PrismaService } from '../prisma/prisma.service';
import { MinioService } from '../minio/minio.service';

type PublicProfileResponse = {
  id: string;
  firstName: string;
  lastName: string;
  avatarURL: string;
  hobbies: string[];
  dob: string;
  description: string;
  phoneNo: string | null;
  email: string | null;
  socials: unknown;
  city: string;
  favoriteDistricts: string[];
  joinedAt: string;
  friendCount: number;
  sessionCount: number;
  sessionsHosted: number;
  isFriend: boolean;
  isPending: boolean;
  mutualFriends: number;
  loyaltyScore: number;
};

type ProfileQuoteResponse = {
  id: string;
  authorId: string;
  profileId: string;
  authorName: string;
  authorAvatar: string;
  content: string;
  createdAt: string;
};

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
    private readonly minio: MinioService,
  ) {}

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
        ...(data.hobbies.length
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

  // ─────────────────────── Public profile ───────────────────────

  /**
   * Returns a public-facing profile for the given user.
   * Phone / email visibility is gated by the profile owner's UserSetting.
   */
  async getProfile(
    viewerId: string,
    profileId: string,
  ): Promise<PublicProfileResponse> {
    try {
      const [user, settings, stat, hobbies] = await Promise.all([
        this.prisma.client.user.findUnique({
          where: { id: profileId },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            dob: true,
            description: true,
            phoneNo: true,
            email: true,
            city: true,
            favoriteDistricts: true,
            socials: true,
            createdAt: true,
          },
        }),
        this.prisma.client.userSetting.findUnique({
          where: { userId: profileId },
        }),
        this.prisma.client.userStat.findUnique({
          where: { userId: profileId },
        }),
        this.prisma.client.userHobby.findMany({
          where: { userId: profileId },
          select: { hobbyName: true },
        }),
      ]);

      if (!user) throw new NotFoundException('User not found');

      const [viewerFriendIds, profileFriendIds, friendship] = await Promise.all(
        [
          this.getFriendIds(viewerId),
          this.getFriendIds(profileId),
          this.prisma.client.friendship.findFirst({
            where: {
              OR: [
                { requesterId: viewerId, receiverId: profileId },
                { requesterId: profileId, receiverId: viewerId },
              ],
            },
          }),
        ],
      );

      const isFriend = friendship?.status === 'ACCEPTED';
      const isPending = friendship?.status === 'PENDING';
      const mutualFriends = viewerFriendIds.filter((id) =>
        profileFriendIds.includes(id),
      ).length;

      // Privacy-gated fields (default PUBLIC when no setting row exists)
      const showPhone = settings?.showPhone ?? 'PUBLIC';
      const showEmail = settings?.showEmail ?? 'PUBLIC';
      const isOwner = viewerId === profileId;
      const canSeePhone =
        isOwner ||
        showPhone === 'PUBLIC' ||
        (showPhone === 'FRIENDS' && isFriend);
      const canSeeEmail =
        isOwner ||
        showEmail === 'PUBLIC' ||
        (showEmail === 'FRIENDS' && isFriend);

      return {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        avatarURL: this.minio.getPublicUrl(user.avatarUrl),
        hobbies: hobbies.map((h) => h.hobbyName),
        dob: user.dob.toISOString(),
        description: user.description ?? '',
        phoneNo: canSeePhone ? user.phoneNo : null,
        email: canSeeEmail ? user.email : null,
        socials: user.socials,
        city: user.city,
        favoriteDistricts: user.favoriteDistricts,
        joinedAt: user.createdAt.toISOString(),
        friendCount: profileFriendIds.length,
        sessionCount: stat?.sessionsJoined ?? 0,
        sessionsHosted: stat?.sessionsHosted ?? 0,
        isFriend,
        isPending,
        mutualFriends,
        loyaltyScore: stat?.loyaltyScore ?? 100,
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get profile ${profileId}: ${message}`);
      throw new BadRequestException('Failed to get profile');
    }
  }

  private async getFriendIds(userId: string): Promise<string[]> {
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

  // ─────────────────────── Quotes ───────────────────────

  /** Returns all quotes left on a user's profile, newest first. */
  async getQuotes(profileId: string): Promise<ProfileQuoteResponse[]> {
    try {
      const quotes = await this.prisma.client.quote.findMany({
        where: { profileId },
        include: {
          author: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return quotes.map((q) => ({
        id: q.id,
        authorId: q.authorId,
        profileId: q.profileId,
        authorName: `${q.author.firstName} ${q.author.lastName}`.trim(),
        authorAvatar: this.minio.getPublicUrl(q.author.avatarUrl),
        content: q.content,
        createdAt: q.createdAt.toISOString(),
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get quotes for ${profileId}: ${message}`);
      throw new BadRequestException('Failed to get quotes');
    }
  }

  /** Adds a quote to a user's profile wall. Any authenticated user may post. */
  async addQuote(
    authorId: string,
    profileId: string,
    content: string,
  ): Promise<ProfileQuoteResponse> {
    try {
      const [profileUser, author] = await Promise.all([
        this.prisma.client.user.findUnique({
          where: { id: profileId },
          select: { id: true },
        }),
        this.prisma.client.user.findUnique({
          where: { id: authorId },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
          },
        }),
      ]);

      if (!profileUser) throw new NotFoundException('User not found');
      if (!author) throw new NotFoundException('Author not found');

      const quote = await this.prisma.client.quote.create({
        data: { authorId, profileId, content },
      });

      return {
        id: quote.id,
        authorId: quote.authorId,
        profileId: quote.profileId,
        authorName: `${author.firstName} ${author.lastName}`.trim(),
        authorAvatar: this.minio.getPublicUrl(author.avatarUrl),
        content: quote.content,
        createdAt: quote.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to add quote: ${message}`);
      throw new BadRequestException('Failed to add quote');
    }
  }

  /**
   * Deletes a quote.
   * The quote author, profile owner, and admins are authorised to delete.
   */
  async deleteQuote(
    requesterId: string,
    quoteId: string,
    isAdmin: boolean,
  ): Promise<void> {
    try {
      const quote = await this.prisma.client.quote.findUnique({
        where: { id: quoteId },
        select: { authorId: true, profileId: true },
      });
      if (!quote) throw new NotFoundException('Quote not found');

      const isAuthorised =
        isAdmin ||
        quote.authorId === requesterId ||
        quote.profileId === requesterId;
      if (!isAuthorised)
        throw new ForbiddenException('Not authorised to delete this quote');

      await this.prisma.client.quote.delete({ where: { id: quoteId } });
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      )
        throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to delete quote ${quoteId}: ${message}`);
      throw new BadRequestException('Failed to delete quote');
    }
  }
}

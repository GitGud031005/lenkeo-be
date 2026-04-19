import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import * as bcrypt from 'bcryptjs';
import type { User } from '@prisma/client';
import type { StringValue } from 'ms';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { UsersService } from '../users/users.service';
import { EmailService } from '../email/email.service';
import { randomUUID } from 'crypto';
import {
  AUTH_QUEUE,
  GOOGLE_STATE_KEY_PREFIX,
  GOOGLE_STATE_TTL,
  RESOLVE_LOCATION_JOB,
} from './auth.constants';
import type { ResolveLocationPayload } from './auth.processor';
import { RedisService } from '../redis/redis.service';
import type { JwtPayload, RequestMeta, GoogleProfile } from './interfaces';
import type { AuthTokensDto, RegisterDto, LoginDto } from './dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly emailService: EmailService,
    private readonly redis: RedisService,
    @InjectQueue(AUTH_QUEUE) private readonly authQueue: Queue,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async login(user: User, meta: RequestMeta): Promise<AuthTokensDto> {
    try {
      const payload: JwtPayload = { sub: user.id, email: user.email };
      const [accessToken, refreshToken] = await Promise.all([
        this.jwtService.signAsync(payload, {
          secret: this.config.jwtSecret,
          expiresIn: this.config.jwtAccessExpiry as StringValue,
        }),
        this.jwtService.signAsync(payload, {
          secret: this.config.jwtRefreshSecret,
          expiresIn: this.config.jwtRefreshExpiry as StringValue,
        }),
      ]);
      const hashedRefresh = await bcrypt.hash(refreshToken, 10);
      const savedToken = await this.usersService.saveRefreshToken(
        user.id,
        hashedRefresh,
        meta.deviceInfo,
        meta.ipAddress,
        meta.location,
      );

      // Resolve location from IP asynchronously — never blocks login
      if (meta.ipAddress) {
        await this.authQueue
          .add(RESOLVE_LOCATION_JOB, {
            refreshTokenId: savedToken.id,
            ipAddress: meta.ipAddress,
          } satisfies ResolveLocationPayload)
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.warn(`Failed to enqueue geo lookup: ${msg}`);
          });
      }

      return { accessToken, refreshToken };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Login failed for user "${user.id}": ${message}`);
      throw new UnauthorizedException('Login failed');
    }
  }

  async logout(userId: string, refreshToken: string): Promise<void> {
    try {
      await this.usersService.deleteRefreshToken(userId, refreshToken);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Logout failed for user "${userId}": ${message}`);
      throw new UnauthorizedException('Logout failed');
    }
  }

  async sendRegisterOtp(email: string): Promise<void> {
    const existing = await this.usersService.findByEmail(email);
    if (existing) throw new ConflictException('Email already registered');
    await this.emailService.sendOtp(email);
  }

  async googleLogin(
    profile: GoogleProfile,
    meta: RequestMeta,
  ): Promise<string> {
    const existingByGoogleId = await this.usersService.findByGoogleId(
      profile.googleId,
    );
    if (existingByGoogleId) {
      return this.createGoogleStateCode(
        await this.login(existingByGoogleId, meta),
      );
    }

    const existingByEmail = await this.usersService.findByEmail(profile.email);
    if (existingByEmail) {
      throw new ConflictException(
        'This email is already registered with password login',
      );
    }

    return this.createGoogleStateCode(profile);
  }

  /**
   * Store the Google OAuth result (tokens or profile) in Redis under a
   * random one-time code. TTL = GOOGLE_STATE_TTL seconds.
   */
  private async createGoogleStateCode(
    result: AuthTokensDto | GoogleProfile,
  ): Promise<string> {
    const code = randomUUID();
    await this.redis.set(
      `${GOOGLE_STATE_KEY_PREFIX}${code}`,
      result,
      GOOGLE_STATE_TTL,
    );
    return code;
  }

  /**
   * Consume a one-time Google OAuth state code from Redis.
   * Returns the stored tokens or profile and immediately deletes the key.
   * Throws BadRequestException if the code is missing or expired.
   */
  async exchangeGoogleCode(
    code: string,
  ): Promise<AuthTokensDto | GoogleProfile> {
    const key = `${GOOGLE_STATE_KEY_PREFIX}${code}`;
    // Atomic GET+DEL — prevents race condition where two concurrent requests
    // both receive the stored data from a separate get/del pair.
    const raw = await this.redis.getClient().getdel(key);
    if (!raw)
      throw new BadRequestException('Invalid or expired Google auth code');
    return JSON.parse(raw) as AuthTokensDto | GoogleProfile;
  }

  async register(dto: RegisterDto, meta: RequestMeta): Promise<AuthTokensDto> {
    try {
      const existing = await this.usersService.findByEmail(dto.email);
      if (existing) throw new ConflictException('Email already registered');

      // OTP verification only required for password-based registration
      if (dto.password) {
        await this.emailService.verifyOtp(dto.email, dto.otpCode!);
      }

      if (!dto.avatarUrl) {
        throw new BadRequestException('Avatar URL is required');
      }

      const user: User = await this.usersService.createUser({
        ...dto,
        avatarUrl: dto.avatarUrl,
      });
      return this.login(user, meta);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Register failed for "${dto.email}": ${message}`);
      throw new BadRequestException('Registration failed');
    }
  }

  async loginWithCredentials(
    dto: LoginDto,
    meta: RequestMeta,
  ): Promise<AuthTokensDto> {
    try {
      const user = await this.usersService.findByEmail(dto.email);
      if (!user || !user.passwordHash)
        throw new UnauthorizedException('Invalid credentials');
      const isValid = await bcrypt.compare(dto.password, user.passwordHash);
      if (!isValid) throw new UnauthorizedException('Invalid credentials');
      return this.login(user, meta);
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Credential login failed for "${dto.email}": ${message}`,
      );
      throw new UnauthorizedException('Login failed');
    }
  }
}

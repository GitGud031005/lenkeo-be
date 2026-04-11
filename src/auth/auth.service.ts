import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { User } from '@prisma/client';
import type { StringValue } from 'ms';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { UsersService } from '../users/users.service';
import { EmailService } from '../email/email.service';
import type { JwtPayload } from './interfaces';
import type { AuthTokensDto, RegisterDto, LoginDto } from './dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly emailService: EmailService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async login(user: User, deviceInfo: string): Promise<AuthTokensDto> {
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
      await this.usersService.saveRefreshToken(
        user.id,
        hashedRefresh,
        deviceInfo,
      );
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

  async register(dto: RegisterDto, deviceInfo: string): Promise<AuthTokensDto> {
    try {
      const existing = await this.usersService.findByEmail(dto.email);
      if (existing) throw new ConflictException('Email already registered');
      await this.emailService.verifyOtp(dto.email, dto.otpCode);
      const user = await this.usersService.createWithPassword(dto);
      return this.login(user, deviceInfo);
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Register failed for "${dto.email}": ${message}`);
      throw new BadRequestException('Registration failed');
    }
  }

  async loginWithCredentials(
    dto: LoginDto,
    deviceInfo: string,
  ): Promise<AuthTokensDto> {
    try {
      const user = await this.usersService.findByEmail(dto.email);
      if (!user || !user.passwordHash)
        throw new UnauthorizedException('Invalid credentials');
      const isValid = await bcrypt.compare(dto.password, user.passwordHash);
      if (!isValid) throw new UnauthorizedException('Invalid credentials');
      return this.login(user, deviceInfo);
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

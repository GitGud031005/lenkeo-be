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
import type { JwtPayload } from './interfaces';
import type { AuthTokensDto, RegisterDto, LoginDto } from './dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async login(user: User): Promise<AuthTokensDto> {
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
      await this.usersService.saveRefreshToken(user.id, hashedRefresh);
      return { accessToken, refreshToken };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Login failed for user "${user.id}": ${message}`);
      throw new UnauthorizedException('Login failed');
    }
  }

  async logout(userId: string): Promise<void> {
    try {
      await this.usersService.saveRefreshToken(userId, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Logout failed for user "${userId}": ${message}`);
      throw new UnauthorizedException('Logout failed');
    }
  }

  async register(dto: RegisterDto): Promise<AuthTokensDto> {
    try {
      const existing = await this.usersService.findByEmail(dto.email);
      if (existing) throw new ConflictException('Email already registered');
      const user = await this.usersService.createWithPassword(dto);
      return this.login(user);
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Register failed for "${dto.email}": ${message}`);
      throw new BadRequestException('Registration failed');
    }
  }

  async loginWithCredentials(dto: LoginDto): Promise<AuthTokensDto> {
    try {
      const user = await this.usersService.findByEmail(dto.email);
      if (!user?.password)
        throw new UnauthorizedException('Invalid credentials');
      const isValid = await bcrypt.compare(dto.password, user.password);
      if (!isValid) throw new UnauthorizedException('Invalid credentials');
      return this.login(user);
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

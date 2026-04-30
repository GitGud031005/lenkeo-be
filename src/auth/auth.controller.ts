/// <reference types="multer" />
import {
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  MaxFileSizeValidator,
  FileTypeValidator,
  Req,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type { User } from '@prisma/client';
import ms from 'ms';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { nodeEnvConfig } from '../common/config';
import type { NodeEnvConfig } from '../common/config';
import { AuthService } from './auth.service';
import { JwtRefreshGuard, GoogleOAuthGuard } from './guards';
import { CurrentUser, Public } from './decorators';
import { RegisterDto, LoginDto, SendOtpDto } from './dto';
import type { GoogleProfile, RequestMeta } from './interfaces';
import { MinioService } from '../minio/minio.service';
import {
  MAX_AVATAR_FILE_SIZE,
  ACCEPTED_AVATAR_TYPES_REGEX,
} from './auth.constants';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly minioService: MinioService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
    @Inject(nodeEnvConfig.KEY) private readonly nodeEnv: NodeEnvConfig,
  ) {}

  private extractMeta(req: Request): RequestMeta {
    // Device info from User-Agent header
    const deviceInfo = (req.headers['user-agent'] ?? 'unknown').substring(
      0,
      255,
    );

    // IP address — prefer X-Forwarded-For (behind proxy/load balancer), fall back to req.ip
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.ip) ?? null;

    // Location — should be resolved asynchronously in a background job or
    // provided by a GeoIP lookup service. For now, stored as null and can be
    // enriched later via:
    //   Option A: `geoip-lite` package (bundled MaxMind DB, no external calls)
    //     import geoip from 'geoip-lite';
    //     const geo = geoip.lookup(ipAddress);
    //     location = geo ? `${geo.city}, ${geo.country}` : null;
    //
    //   Option B: External API (e.g. ipinfo.io, ip-api.com) called in a BullMQ
    //     job after login, so it never slows down authentication.
    const location: string | null = null;

    return { deviceInfo, ipAddress, location };
  }

  // private setTokenCookies(res: Response, tokens: AuthTokensDto): void {
  private setRefreshCookie(res: Response, refreshToken: string): void {
    const { isProduction } = this.nodeEnv;
    // res.cookie('access_token', tokens.accessToken, {
    //   httpOnly: true,
    //   sameSite: 'lax',
    //   secure: isProduction,
    //   maxAge: ms(this.config.jwtAccessExpiry as ms.StringValue),
    // });

    // res.cookie('refresh_token', tokens.refreshToken, {
    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      maxAge: ms(this.config.jwtRefreshExpiry as ms.StringValue),
    });
  }

  @Public()
  @Get('google')
  @UseGuards(GoogleOAuthGuard)
  googleLogin() {
    // Passport redirects to Google — no body needed
  }

  @Public()
  @Post('register/send-otp')
  async sendRegisterOtp(@Body() dto: SendOtpDto) {
    await this.authService.sendRegisterOtp(dto.email);
    return { message: 'OTP sent successfully' };
  }

  @Public()
  @Post('register')
  @UseInterceptors(FileInterceptor('avatar'))
  async register(
    @Body() dto: RegisterDto,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_AVATAR_FILE_SIZE }),
          new FileTypeValidator({ fileType: ACCEPTED_AVATAR_TYPES_REGEX }),
        ],
        fileIsRequired: false,
      }),
    )
    avatar: Express.Multer.File | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (avatar) {
      const objectName = `avatars/${Date.now()}-${avatar.originalname}`;
      dto.avatarUrl = this.minioService.getPublicUrl(
        await this.minioService.upload(
          objectName,
          avatar.buffer,
          avatar.size,
          avatar.mimetype,
        ),
      );
    } else if (dto.avatarUrl) {
      // Google OAuth flow — download the Google CDN avatar and mirror it in MinIO
      dto.avatarUrl = this.minioService.getPublicUrl(
        await this.minioService.downloadAndUpload(dto.avatarUrl, 'avatars'),
      );
    }

    if (!dto.avatarUrl) {
      throw new BadRequestException(
        'An avatar is required. Upload a file or provide a Google avatar URL.',
      );
    }

    const tokens = await this.authService.register(dto, this.extractMeta(req));
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Post('login')
  async loginLocal(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.loginWithCredentials(
      dto,
      this.extractMeta(req),
    );
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Get('google/callback')
  @UseGuards(GoogleOAuthGuard)
  async googleCallback(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const profile = req.user as GoogleProfile;
    // Store result in Redis; returns an opaque one-time code
    const code = await this.authService.googleLogin(
      profile,
      this.extractMeta(req),
    );
    // Redirect to a neutral FE callback route; the frontend decides whether
    // to continue with login or registration after exchanging the code.
    res.redirect(`${this.nodeEnv.frontendUrl}/oauth/callback?code=${code}`);
  }

  /**
   * FE calls this (via client-side fetch) to exchange the one-time code for
   * actual data. The code is consumed immediately on first use and expires in
   * 5 minutes. Tokens or Google profile are never exposed in the URL.
   */
  @Public()
  @Get('google/exchange')
  async googleExchange(
    @Query('code') code: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!code) throw new BadRequestException('Missing code');
    const result = await this.authService.exchangeGoogleCode(code);

    if ('accessToken' in result) {
      // Existing user — set HttpOnly refresh cookie and return access token
      this.setRefreshCookie(res, result.refreshToken);
      return { type: 'login' as const, accessToken: result.accessToken };
    }

    // New user — return Google profile for FE to pre-fill the registration form
    return {
      type: 'register' as const,
      googleId: result.googleId,
      email: result.email,
      firstName: result.firstName,
      lastName: result.lastName,
      avatarUrl: result.avatarUrl ?? null,
    };
  }

  @Public()
  @Post('refresh')
  @UseGuards(JwtRefreshGuard)
  async refresh(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.login(user, this.extractMeta(req));
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Post('logout')
  async logout(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken =
      (req.cookies as Record<string, string>)?.refresh_token ?? '';
    await this.authService.logout(user.id, refreshToken);
    res.clearCookie('refresh_token', {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.nodeEnv.isProduction,
    });
    return { message: 'Logged out successfully' };
  }

  @Get('me')
  me(@CurrentUser() user: User) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { passwordHash: _p, ...publicUser } = user;
    return publicUser;
  }
}

import {
  Controller,
  Get,
  Inject,
  Post,
  Body,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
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
// import type { AuthTokensDto } from './dto';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
    @Inject(nodeEnvConfig.KEY) private readonly nodeEnv: NodeEnvConfig,
  ) {}

  private deviceInfo(req: Request): string {
    return (req.headers['user-agent'] ?? 'unknown').substring(0, 255);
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
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.register(dto, this.deviceInfo(req));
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
      this.deviceInfo(req),
    );
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Get('google/callback')
  @UseGuards(GoogleOAuthGuard)
  async googleCallback(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.login(user, this.deviceInfo(req));
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Post('refresh')
  @UseGuards(JwtRefreshGuard)
  async refresh(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.login(user, this.deviceInfo(req));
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

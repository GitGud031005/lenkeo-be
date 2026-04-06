import {
  Controller,
  Get,
  Inject,
  Post,
  Body,
  UseGuards,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { User } from '@prisma/client';
import ms from 'ms';
import { authConfig } from '../common/config';
import type { AuthConfig } from '../common/config';
import { nodeEnvConfig } from '../common/config';
import type { NodeEnvConfig } from '../common/config';
import { AuthService } from './auth.service';
import { JwtRefreshGuard, GoogleOAuthGuard } from './guards';
import { CurrentUser, Public } from './decorators';
import { RegisterDto, LoginDto } from './dto';
// import type { AuthTokensDto } from './dto';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
    @Inject(nodeEnvConfig.KEY) private readonly nodeEnv: NodeEnvConfig,
  ) {}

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
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.register(dto);
    // this.setTokenCookies(res, tokens);
    // return { message: 'Registered successfully' };
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Post('login')
  async loginLocal(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.loginWithCredentials(dto);
    // this.setTokenCookies(res, tokens);
    // return { message: 'Logged in successfully' };
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Get('google/callback')
  @UseGuards(GoogleOAuthGuard)
  async googleCallback(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.login(user);
    // this.setTokenCookies(res, tokens);
    // return { message: 'Logged in successfully' };
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Public()
  @Post('refresh')
  @UseGuards(JwtRefreshGuard)
  async refresh(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.login(user);
    // this.setTokenCookies(res, tokens);
    // return { message: 'Token refreshed successfully' };
    this.setRefreshCookie(res, tokens.refreshToken);
    return { accessToken: tokens.accessToken };
  }

  @Post('logout')
  async logout(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(user.id);
    // res.clearCookie('access_token', {
    //   httpOnly: true,
    //   sameSite: 'lax',
    //   secure: this.nodeEnv.isProduction,
    // });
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
    const { password: _p, refreshToken: _r, ...publicUser } = user;
    return publicUser;
  }
}

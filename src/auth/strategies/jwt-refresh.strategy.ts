import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { authConfig } from '../../common/config';
import type { AuthConfig } from '../../common/config';
import { UsersService } from '../../users/users.service';
import type { JwtPayload } from '../interfaces';
import { JWT_REFRESH_STRATEGY } from '../auth.constants';

@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
  Strategy,
  JWT_REFRESH_STRATEGY,
) {
  constructor(
    @Inject(authConfig.KEY) config: AuthConfig,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) =>
          (req?.cookies as Record<string, string>)?.refresh_token ?? null,
      ]),
      ignoreExpiration: false,
      secretOrKey: config.jwtRefreshSecret,
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload) {
    const refreshToken =
      (req.cookies as Record<string, string>)?.refresh_token ?? '';
    if (!refreshToken) throw new UnauthorizedException();
    return await this.usersService.validateRefreshToken(
      payload.sub,
      refreshToken,
    );
  }
}

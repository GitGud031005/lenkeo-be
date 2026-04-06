import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
// import type { Request } from 'express';
import { authConfig } from '../../common/config';
import type { AuthConfig } from '../../common/config';
import { UsersService } from '../../users/users.service';
import type { JwtPayload } from '../interfaces';
import { JWT_STRATEGY } from '../auth.constants';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, JWT_STRATEGY) {
  constructor(
    @Inject(authConfig.KEY) config: AuthConfig,
    private readonly usersService: UsersService,
  ) {
    super({
      // jwtFromRequest: ExtractJwt.fromExtractors([
      //   (req: Request) =>
      //     (req?.cookies as Record<string, string>)?.access_token ?? null,
      // ]),
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),

      ignoreExpiration: false,
      secretOrKey: config.jwtSecret,
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.usersService.findOne(payload.sub);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}

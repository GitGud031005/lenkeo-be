import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-google-oauth20';
import { authConfig } from '../../common/config';
import type { AuthConfig } from '../../common/config';
import { UsersService } from '../../users/users.service';
import { GOOGLE_STRATEGY } from '../auth.constants';

@Injectable()
export class GoogleStrategy extends PassportStrategy(
  Strategy,
  GOOGLE_STRATEGY,
) {
  constructor(
    @Inject(authConfig.KEY) config: AuthConfig,
    private readonly usersService: UsersService,
  ) {
    super({
      clientID: config.googleClientId,
      clientSecret: config.googleClientSecret,
      callbackURL: config.googleCallbackUrl,
      scope: ['email', 'profile'],
    });
  }

  async validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ) {
    const email = profile.emails?.[0]?.value ?? null;
    if (!email) {
      throw new UnauthorizedException('Google account does not provide email');
    }
    const avatarUrl = profile.photos?.[0]?.value ?? null;
    const firstName = profile.name?.givenName ?? profile.displayName ?? '';
    const lastName = profile.name?.familyName ?? '';
    return await this.usersService.upsertFromGoogle({
      googleId: profile.id,
      email,
      firstName,
      lastName,
      avatarUrl,
    });
  }
}

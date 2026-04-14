import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-google-oauth20';
import { authConfig } from '../../common/config';
import type { AuthConfig } from '../../common/config';
import { GOOGLE_STRATEGY } from '../auth.constants';
import type { GoogleProfile } from '../interfaces';

@Injectable()
export class GoogleStrategy extends PassportStrategy(
  Strategy,
  GOOGLE_STRATEGY,
) {
  constructor(@Inject(authConfig.KEY) config: AuthConfig) {
    super({
      clientID: config.googleClientId,
      clientSecret: config.googleClientSecret,
      callbackURL: config.googleCallbackUrl,
      scope: ['email', 'profile'],
    });
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): GoogleProfile {
    const email = profile.emails?.[0]?.value ?? null;
    if (!email) {
      throw new UnauthorizedException('Google account does not provide email');
    }
    return {
      googleId: profile.id,
      email,
      firstName: profile.name?.givenName ?? profile.displayName ?? '',
      lastName: profile.name?.familyName ?? '',
      avatarUrl: profile.photos?.[0]?.value ?? null,
    };
  }
}

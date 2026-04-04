import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  JWT_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRY: z.string().default('15m'),
  JWT_REFRESH_EXPIRY: z.string().default('7d'),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_CALLBACK_URL: z.url(),
});

export const authConfig = registerAs('auth', () => {
  const parsed = parseEnv(schema, 'auth');
  return {
    jwtSecret: parsed.JWT_SECRET,
    jwtRefreshSecret: parsed.JWT_REFRESH_SECRET,
    jwtAccessExpiry: parsed.JWT_ACCESS_EXPIRY,
    jwtRefreshExpiry: parsed.JWT_REFRESH_EXPIRY,
    googleClientId: parsed.GOOGLE_CLIENT_ID,
    googleClientSecret: parsed.GOOGLE_CLIENT_SECRET,
    googleCallbackUrl: parsed.GOOGLE_CALLBACK_URL,
  };
});

export type AuthConfig = ConfigType<typeof authConfig>;

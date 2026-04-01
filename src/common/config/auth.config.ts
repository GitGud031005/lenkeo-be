import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  JWT_SECRET: z.string().min(16),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
});

export const authConfig = registerAs('auth', () => {
  const parsed = parseEnv(schema, 'auth');
  return {
    jwtSecret: parsed.JWT_SECRET,
    googleClientId: parsed.GOOGLE_CLIENT_ID,
    googleClientSecret: parsed.GOOGLE_CLIENT_SECRET,
  };
});

export type AuthConfig = ConfigType<typeof authConfig>;

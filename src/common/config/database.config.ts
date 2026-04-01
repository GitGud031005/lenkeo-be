import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  DATABASE_URL: z.url(),
});

export const databaseConfig = registerAs('database', () => {
  const parsed = parseEnv(schema, 'database');
  return {
    url: parsed.DATABASE_URL,
  };
});

export type DatabaseConfig = ConfigType<typeof databaseConfig>;

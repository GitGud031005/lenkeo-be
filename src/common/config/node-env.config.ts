import { registerAs } from '@nestjs/config';
import { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGIN: z.string().default('*'),
});

export const nodeEnvConfig = registerAs('nodeEnv', () => {
  const parsed = parseEnv(schema, 'nodeEnv');
  return {
    nodeEnv: parsed.NODE_ENV,
    isProduction: parsed.NODE_ENV === 'production',
    port: parsed.PORT,
    corsOrigin: parsed.CORS_ORIGIN,
  };
});

export type NodeEnvConfig = ConfigType<typeof nodeEnvConfig>;

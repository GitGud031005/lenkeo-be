import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  PAYOS_CLIENT_ID: z.string().min(1),
  PAYOS_API_KEY: z.string().min(1),
  PAYOS_CHECKSUM_KEY: z.string().min(1),
});

export const payosConfig = registerAs('payos', () => {
  const parsed = parseEnv(schema, 'payos');
  return {
    clientId: parsed.PAYOS_CLIENT_ID,
    apiKey: parsed.PAYOS_API_KEY,
    checksumKey: parsed.PAYOS_CHECKSUM_KEY,
  };
});

export type PayosConfig = ConfigType<typeof payosConfig>;

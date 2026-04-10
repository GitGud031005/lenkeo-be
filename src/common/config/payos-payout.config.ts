import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  PAYOS_PAYOUT_CLIENT_ID: z.string().min(1),
  PAYOS_PAYOUT_API_KEY: z.string().min(1),
  PAYOS_PAYOUT_CHECKSUM_KEY: z.string().min(1),
});

export const payosPayoutConfig = registerAs('payos-payout', () => {
  const parsed = parseEnv(schema, 'payos-payout');
  return {
    clientId: parsed.PAYOS_PAYOUT_CLIENT_ID,
    apiKey: parsed.PAYOS_PAYOUT_API_KEY,
    checksumKey: parsed.PAYOS_PAYOUT_CHECKSUM_KEY,
  };
});

export type PayosPayoutConfig = ConfigType<typeof payosPayoutConfig>;

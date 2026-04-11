import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  EMAIL_HOST: z.string().min(1).default('smtp.gmail.com'),
  EMAIL_PORT: z.coerce.number().int().positive().default(587),
  EMAIL_USER: z.string().min(1),
  EMAIL_PASSWORD: z.string().min(1),
  EMAIL_FROM_NAME: z.string().min(1),
});

export const emailConfig = registerAs('email', () => {
  const parsed = parseEnv(schema, 'email');
  return {
    host: parsed.EMAIL_HOST,
    port: parsed.EMAIL_PORT,
    user: parsed.EMAIL_USER,
    password: parsed.EMAIL_PASSWORD,
    fromName: parsed.EMAIL_FROM_NAME,
  };
});

export type EmailConfig = ConfigType<typeof emailConfig>;

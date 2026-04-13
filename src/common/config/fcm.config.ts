import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  FCM_PROJECT_ID: z.string().min(1),
  FCM_CLIENT_EMAIL: z.string().min(1),
  FCM_PRIVATE_KEY: z.string().min(1),
  FCM_ICON_URL: z.url().optional(),
});

export const fcmConfig = registerAs('fcm', () => {
  const parsed = parseEnv(schema, 'fcm');
  return {
    projectId: parsed.FCM_PROJECT_ID,
    clientEmail: parsed.FCM_CLIENT_EMAIL,
    privateKey: parsed.FCM_PRIVATE_KEY.replace(/\\n/g, '\n'),
    iconUrl: parsed.FCM_ICON_URL ?? null,
  };
});

export type FcmConfig = ConfigType<typeof fcmConfig>;

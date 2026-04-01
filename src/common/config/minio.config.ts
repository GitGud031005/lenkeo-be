import { registerAs, ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './parse-env';

const schema = z.object({
  MINIO_ENDPOINT: z.string().min(1),
  MINIO_PORT: z.coerce.number().int().positive().default(9000),
  MINIO_USE_SSL: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  MINIO_REGION: z.string().default('us-east-1'),
  MINIO_ACCESS_KEY: z.string().min(1),
  MINIO_SECRET_KEY: z.string().min(1),
  MINIO_BUCKET_NAME: z.string().min(1),
});

export const minioConfig = registerAs('minio', () => {
  const parsed = parseEnv(schema, 'minio');
  return {
    endPoint: parsed.MINIO_ENDPOINT,
    port: parsed.MINIO_PORT,
    useSSL: parsed.MINIO_USE_SSL,
    region: parsed.MINIO_REGION,
    accessKey: parsed.MINIO_ACCESS_KEY,
    secretKey: parsed.MINIO_SECRET_KEY,
    bucket: parsed.MINIO_BUCKET_NAME,
  };
});

export type MinioConfig = ConfigType<typeof minioConfig>;

import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import { minioConfig } from '../common/config';
import { MINIO_CLIENT, MINIO_PUBLIC_CLIENT } from './minio.constants';
import { MinioService } from './minio.service';
// import { MinioController } from './minio.controller';

// NOTE: MinIO is S3-compatible. We use the AWS SDK S3Client pointed at the
// MinIO endpoint via `endpoint` + `forcePathStyle: true`.
// Previously used the `minio` npm SDK — commented out below for reference.

// ─── MINIO SDK (old) ──────────────────────────────────────────────────────────
// import * as Minio from 'minio';
// useFactory: (config) => new Minio.Client({
//   endPoint: config.endPoint, port: config.port, useSSL: config.useSSL,
//   region: config.region, accessKey: config.accessKey, secretKey: config.secretKey,
// })
// ──────────────────────────────────────────────────────────────────────────────

// Builds an S3Client.
// - For real AWS S3: leave endpoint/port null — the SDK auto-resolves.
// - For MinIO (local dev): pass a custom endpoint + port + forcePathStyle.

function buildS3Client(
  endpoint: string | null,
  port: number | null,
  useSSL: boolean,
  region: string,
  accessKey: string,
  secretKey: string,
): S3Client {
  const isCustomEndpoint = !!endpoint;
  const protocol = useSSL ? 'https' : 'http';
  return new S3Client({
    ...(isCustomEndpoint && port
      ? { endpoint: `${protocol}://${endpoint}:${port}`, forcePathStyle: true } // required for MinIO
      : {}),
    region,
    credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
  });
}

@Global()
@Module({
  providers: [
    {
      provide: MINIO_CLIENT,
      inject: [minioConfig.KEY],
      useFactory: (config: ConfigType<typeof minioConfig>): S3Client =>
        buildS3Client(
          config.endPoint,
          config.port,
          config.useSSL,
          config.region,
          config.accessKey,
          config.secretKey,
        ),
    },
    {
      provide: MINIO_PUBLIC_CLIENT,
      inject: [minioConfig.KEY],
      useFactory: (config: ConfigType<typeof minioConfig>): S3Client => {
        if (!config.publicEndpoint) {
          // No public endpoint override — reuse the same client config
          return buildS3Client(
            config.endPoint,
            config.port,
            config.useSSL,
            config.region,
            config.accessKey,
            config.secretKey,
          );
        }
        // Parse public endpoint — accepts "host:port" or full URL (MinIO dev only)
        const urlString = config.publicEndpoint.includes('://')
          ? config.publicEndpoint
          : `${config.useSSL ? 'https' : 'http'}://${config.publicEndpoint}`;
        const url = new URL(urlString);
        const port = url.port
          ? parseInt(url.port, 10)
          : config.useSSL
            ? 443
            : 80;
        return buildS3Client(
          url.hostname,
          port,
          config.useSSL,
          config.region,
          config.accessKey,
          config.secretKey,
        );
      },
    },
    MinioService,
  ],
  // controllers: [MinioController],
  exports: [MinioService],
})
export class MinioModule {}

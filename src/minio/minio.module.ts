import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import * as Minio from 'minio';
import { minioConfig } from '../common/config';
import { MinioService } from './minio.service';

export const MINIO_CLIENT = 'MINIO_CLIENT';
export const MINIO_PUBLIC_CLIENT = 'MINIO_PUBLIC_CLIENT';

@Global()
@Module({
  providers: [
    {
      provide: MINIO_CLIENT,
      inject: [minioConfig.KEY],
      useFactory: (config: ConfigType<typeof minioConfig>) =>
        new Minio.Client({
          endPoint: config.endPoint,
          port: config.port,
          useSSL: config.useSSL,
          region: config.region,
          accessKey: config.accessKey,
          secretKey: config.secretKey,
        }),
    },
    {
      provide: MINIO_PUBLIC_CLIENT,
      inject: [minioConfig.KEY],
      useFactory: (config: ConfigType<typeof minioConfig>): Minio.Client => {
        if (!config.publicEndpoint) {
          return new Minio.Client({
            endPoint: config.endPoint,
            port: config.port,
            useSSL: config.useSSL,
            region: config.region,
            accessKey: config.accessKey,
            secretKey: config.secretKey,
          });
        }
        const colonIndex = config.publicEndpoint.indexOf(':');
        const publicHost =
          colonIndex !== -1
            ? config.publicEndpoint.slice(0, colonIndex)
            : config.publicEndpoint;
        const publicPort =
          colonIndex !== -1
            ? parseInt(config.publicEndpoint.slice(colonIndex + 1), 10)
            : config.port;
        return new Minio.Client({
          endPoint: publicHost,
          port: publicPort,
          useSSL: config.useSSL,
          region: config.region,
          accessKey: config.accessKey,
          secretKey: config.secretKey,
        });
      },
    },
    MinioService,
  ],
  exports: [MinioService],
})
export class MinioModule {}

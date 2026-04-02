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
        // format to valid URL
        const urlString = config.publicEndpoint.includes('://')
          ? config.publicEndpoint
          : `${config.useSSL ? 'https' : 'http'}://${config.publicEndpoint}`;

        const url = new URL(urlString);

        return new Minio.Client({
          endPoint: url.hostname,
          // port inference base on SSL
          port: url.port ? parseInt(url.port, 10) : config.useSSL ? 443 : 80,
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

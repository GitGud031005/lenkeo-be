import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { databaseConfig } from '../common/config';
import { PRISMA_CLIENT } from './prisma.constants';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      inject: [databaseConfig.KEY],
      useFactory: (config: ConfigType<typeof databaseConfig>): PrismaClient => {
        // Strip sslmode from the URL — ssl is handled explicitly below so the
        // pg driver doesn't override rejectUnauthorized via the query string.
        const url = new URL(config.url);
        url.searchParams.delete('sslmode');
        const isProduction = process.env.NODE_ENV === 'production';
        const adapter = new PrismaPg({
          connectionString: url.toString(),
          ...(isProduction && { ssl: { rejectUnauthorized: false } }),
        });
        return new PrismaClient({ adapter });
      },
    },
    PrismaService,
  ],
  exports: [PrismaService],
})
export class PrismaModule {}

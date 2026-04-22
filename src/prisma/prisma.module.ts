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
        const adapter = new PrismaPg({
          connectionString: config.url,
          ssl: { rejectUnauthorized: false },
        });
        return new PrismaClient({ adapter });
      },
    },
    PrismaService,
  ],
  exports: [PrismaService],
})
export class PrismaModule {}

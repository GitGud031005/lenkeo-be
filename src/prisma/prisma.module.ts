import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { databaseConfig } from '../common/config';
import { PrismaService } from './prisma.service';

export const PRISMA_CLIENT = 'PRISMA_CLIENT';

@Global()
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT,
      inject: [databaseConfig.KEY],
      useFactory: (config: ConfigType<typeof databaseConfig>): PrismaClient => {
        const adapter = new PrismaPg({ connectionString: config.url });
        return new PrismaClient({ adapter });
      },
    },
    PrismaService,
  ],
  exports: [PrismaService],
})
export class PrismaModule {}

import { Global, Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import Redis from 'ioredis';
import { redisConfig } from '../common/config';
import { REDIS_CLIENT } from './redis.constants';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [redisConfig.KEY],
      useFactory: (config: ConfigType<typeof redisConfig>): Redis =>
        new Redis({
          host: config.host,
          port: config.port,
          password: config.password,
          maxRetriesPerRequest: null, // required by BullMQ if used later
          retryStrategy: (times) => Math.min(times * 1000, 3000), // auto-reconnect, capped at 3 s
        }),
    },
    RedisService,
  ],
  exports: [RedisService],
})
export class RedisModule {}

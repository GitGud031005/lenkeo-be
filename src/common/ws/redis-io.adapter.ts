import { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server, ServerOptions } from 'socket.io';
import { RedisService } from '../../redis/redis.service';

/**
 * A custom Socket.IO adapter that uses Redis pub/sub to broadcast
 * events across all server instances (horizontal scaling).
 *
 * Uses two dedicated ioredis connections (pub + sub) cloned from the
 * existing `RedisService` client so connection config is never duplicated.
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor!: ReturnType<typeof createAdapter>;

  constructor(private readonly app: INestApplication) {
    super(app);
  }

  /**
   * Must be called once after the app is created but before
   * `app.useWebSocketAdapter()`.
   */
  connectToRedis(): void {
    const redisService = this.app.get(RedisService);
    const pubClient = redisService.getClient().duplicate();
    const subClient = redisService.getClient().duplicate();

    this.adapterConstructor = createAdapter(pubClient, subClient);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    server.adapter(this.adapterConstructor);
    return server;
  }
}

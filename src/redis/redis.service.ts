import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_CLIENT } from './redis.constants';

@Injectable()
export class RedisService implements OnModuleInit {
  private readonly logger = new Logger(RedisService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  async onModuleInit() {
    await this.connect();
  }

  // ─── Connection ──────────────────────────────────────────────────────

  private async connect(retries = 10, delayMs = 3000) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        await this.client.ping();
        this.logger.log('Redis connection established.');
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt < retries) {
          this.logger.warn(
            `Redis not ready (attempt ${attempt}/${retries}): ${message}. Retrying in ${delayMs}ms…`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        } else {
          this.logger.error(
            `Redis failed after ${retries} attempts: ${message}`,
          );
          throw new Error(
            `Failed to connect to Redis after ${retries} attempts: ${message}`,
          );
        }
      }
    }
  }

  // ─── Cache helpers ───────────────────────────────────────────────────

  /**
   * Get a cached value. Returns `null` on miss.
   */
  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  }

  /**
   * Set a cached value with an optional TTL in seconds.
   * Omitting `ttl` stores the key indefinitely.
   */
  async set(key: string, value: unknown, ttl?: number): Promise<void> {
    const serialized = JSON.stringify(value);
    if (ttl) {
      await this.client.set(key, serialized, 'EX', ttl);
    } else {
      await this.client.set(key, serialized);
    }
  }

  /**
   * Delete one or more keys.
   */
  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.client.del(...keys);
  }

  /**
   * Delete all keys matching a glob pattern (e.g. `user:123:*`).
   * Uses SCAN internally — safe for production.
   */
  async delByPattern(pattern: string): Promise<number> {
    let deleted = 0;
    let cursor = '0';

    do {
      const [nextCursor, keys] = await this.client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100,
      );
      cursor = nextCursor;
      if (keys.length > 0) {
        deleted += await this.client.del(...keys);
      }
    } while (cursor !== '0');

    return deleted;
  }

  /**
   * Check if a key exists.
   */
  async exists(key: string): Promise<boolean> {
    return (await this.client.exists(key)) === 1;
  }

  /**
   * Set TTL on an existing key (seconds).
   */
  async expire(key: string, ttl: number): Promise<boolean> {
    return (await this.client.expire(key, ttl)) === 1;
  }

  /**
   * Get the remaining TTL of a key in seconds.
   * Returns -1 if no TTL, -2 if the key does not exist.
   */
  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  /**
   * Increment a numeric key by `amount` (default 1).
   */
  async incr(key: string, amount = 1): Promise<number> {
    return this.client.incrby(key, amount);
  }

  // ─── Hash helpers ────────────────────────────────────────────────────

  /**
   * Set one field in a hash.
   */
  async hset(key: string, field: string, value: unknown): Promise<void> {
    await this.client.hset(key, field, JSON.stringify(value));
  }

  /**
   * Set multiple fields in a hash at once.
   */
  async hmset(
    key: string,
    data: Record<string, unknown>,
    ttl?: number,
  ): Promise<void> {
    const flat: Record<string, string> = {};
    for (const [f, v] of Object.entries(data)) {
      flat[f] = JSON.stringify(v);
    }
    await this.client.hmset(key, flat);
    if (ttl) await this.client.expire(key, ttl);
  }

  /**
   * Get a single field from a hash. Returns `null` on miss.
   */
  async hget<T = unknown>(key: string, field: string): Promise<T | null> {
    const raw = await this.client.hget(key, field);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  }

  /**
   * Get all fields from a hash. Returns `null` if the key does not exist.
   */
  async hgetall<T = Record<string, unknown>>(key: string): Promise<T | null> {
    const raw = await this.client.hgetall(key);
    if (!raw || Object.keys(raw).length === 0) return null;
    const parsed: Record<string, unknown> = {};
    for (const [f, v] of Object.entries(raw)) {
      parsed[f] = JSON.parse(v);
    }
    return parsed as T;
  }

  /**
   * Increment a numeric hash field by `amount` (default 1).
   * The field is created with `amount` if it does not exist.
   */
  async hincrby(key: string, field: string, amount = 1): Promise<number> {
    return this.client.hincrby(key, field, amount);
  }

  /**
   * Delete one or more fields from a hash.
   */
  async hdel(key: string, ...fields: string[]): Promise<number> {
    if (fields.length === 0) return 0;
    return this.client.hdel(key, ...fields);
  }

  // ─── Sorted Set helpers ──────────────────────────────────────────────

  /**
   * Add one member to a sorted set, or update its score if it already exists.
   */
  async zadd(key: string, score: number, member: string): Promise<number> {
    return this.client.zadd(key, score, member);
  }

  /**
   * Add multiple members to a sorted set at once.
   * `entries` is an array of `[score, member]` tuples.
   */
  async zaddMulti(
    key: string,
    entries: [score: number, member: string][],
  ): Promise<number> {
    if (entries.length === 0) return 0;
    const args: (string | number)[] = [];
    for (const [score, member] of entries) {
      args.push(score, member);
    }
    return this.client.zadd(key, ...args);
  }

  /**
   * Get members by ascending score (lowest first).
   * Returns members between `start` and `stop` indices (0-based, inclusive).
   */
  async zrange(key: string, start: number, stop: number): Promise<string[]> {
    return this.client.zrange(key, start, stop);
  }

  /**
   * Get members by descending score (highest first).
   * Returns members between `start` and `stop` indices (0-based, inclusive).
   */
  async zrevrange(key: string, start: number, stop: number): Promise<string[]> {
    return this.client.zrevrange(key, start, stop);
  }

  /**
   * Get members with scores, sorted by descending score.
   * Returns an array of `{ member, score }` objects.
   */
  async zrevrangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<{ member: string; score: number }[]> {
    const raw = await this.client.zrevrange(key, start, stop, 'WITHSCORES');
    const result: { member: string; score: number }[] = [];
    for (let i = 0; i < raw.length; i += 2) {
      result.push({ member: raw[i], score: Number(raw[i + 1]) });
    }
    return result;
  }

  /**
   * Remove one or more members from a sorted set.
   */
  async zrem(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.client.zrem(key, ...members);
  }

  /**
   * Get the score of a member. Returns `null` if not in the set.
   */
  async zscore(key: string, member: string): Promise<number | null> {
    const score = await this.client.zscore(key, member);
    return score === null ? null : Number(score);
  }

  /**
   * Get the number of members in a sorted set.
   */
  async zcard(key: string): Promise<number> {
    return this.client.zcard(key);
  }

  /**
   * Get the rank of a member (0-based, lowest score = 0).
   * Returns `null` if the member is not in the set.
   */
  async zrank(key: string, member: string): Promise<number | null> {
    return this.client.zrank(key, member);
  }

  /**
   * Get the reverse rank of a member (0-based, highest score = 0).
   * Returns `null` if the member is not in the set.
   */
  async zrevrank(key: string, member: string): Promise<number | null> {
    return this.client.zrevrank(key, member);
  }

  /**
   * Expose the raw ioredis client for advanced use cases
   * (pub/sub, Lua scripts, pipelines, etc.).
   */
  getClient(): Redis {
    return this.client;
  }
}

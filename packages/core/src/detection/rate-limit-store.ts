/**
 * Pluggable store interface for cluster-aware rate limiting (e.g. Redis, Valkey).
 */
export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<number>;
  getCount(key: string, windowMs: number): Promise<number>;
  reset(key: string): Promise<void>;
}

interface StoredWindow {
  count: number;
  expiresAt: number;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly windows: Map<string, StoredWindow> = new Map();

  async increment(key: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const existing = this.windows.get(key);
    if (!existing || existing.expiresAt <= now) {
      this.windows.set(key, { count: 1, expiresAt: now + windowMs });
      return 1;
    }
    existing.count += 1;
    return existing.count;
  }

  async getCount(key: string, _windowMs: number): Promise<number> {
    const now = Date.now();
    const existing = this.windows.get(key);
    if (!existing || existing.expiresAt <= now) {
      if (existing) this.windows.delete(key);
      return 0;
    }
    return existing.count;
  }

  async reset(key: string): Promise<void> {
    this.windows.delete(key);
  }
}

/**
 * Minimal subset of commands implemented by ioredis, node-redis, and Upstash clients.
 */
export interface RedisLikeClient {
  incr(key: string): Promise<number>;
  pexpire(key: string, milliseconds: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<unknown>;
}

/**
 * Cluster-aware RateLimitStore backed by any Redis-compatible client.
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly client: RedisLikeClient;
  private readonly prefix: string;

  constructor(client: RedisLikeClient, prefix = 'phantomwall:rl:') {
    this.client = client;
    this.prefix = prefix;
  }

  async increment(key: string, windowMs: number): Promise<number> {
    const namespaced = `${this.prefix}${key}`;
    const count = await this.client.incr(namespaced);
    if (count === 1) {
      await this.client.pexpire(namespaced, windowMs);
    }
    return count;
  }

  async getCount(key: string, _windowMs: number): Promise<number> {
    const raw = await this.client.get(`${this.prefix}${key}`);
    return raw ? parseInt(raw, 10) || 0 : 0;
  }

  async reset(key: string): Promise<void> {
    await this.client.del(`${this.prefix}${key}`);
  }
}

export interface SessionStore<T> {
  get(key: string): Promise<T | undefined>;
  set(key: string, value: T, ttlMs?: number, ip?: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  size(): Promise<number>;
  clear(): Promise<void>;
}

export interface InMemorySessionStoreOptions {
  /** Maximum number of sessions held in LRU cache. Default: 10,000. */
  maxSize?: number;
  /** Default inactive session TTL in ms. Default: 30 minutes. */
  defaultTtlMs?: number;
  /** Absolute maximum lifetime in ms regardless of activity. Default: 24 hours. */
  maxAbsoluteTtlMs?: number;
  /** Max concurrent sessions allowed per IP address. Default: 50. */
  maxSessionsPerIp?: number;
  /** Optional callback fired when a session expires or is evicted. */
  onExpire?: (key: string) => void;
}

interface StoredEntry<T> {
  value: T;
  createdAt: number;
  expiresAt: number;
  ip?: string;
}

const DEFAULT_MAX_SIZE = 10_000;
const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ABSOLUTE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_SESSIONS_PER_IP = 50;

/**
 * LRU in-memory session store with inactive TTL, absolute max TTL,
 * and per-IP session exhaustion protection.
 */
export class InMemorySessionStore<T> implements SessionStore<T> {
  private readonly entries = new Map<string, StoredEntry<T>>();
  private readonly ipCounts = new Map<string, number>();
  private readonly maxSize: number;
  private readonly defaultTtlMs: number;
  private readonly maxAbsoluteTtlMs: number;
  private readonly maxSessionsPerIp: number;
  private readonly onExpire?: (key: string) => void;

  constructor(options: InMemorySessionStoreOptions = {}) {
    this.maxSize = options.maxSize ?? DEFAULT_MAX_SIZE;
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS;
    this.maxAbsoluteTtlMs = options.maxAbsoluteTtlMs ?? DEFAULT_MAX_ABSOLUTE_TTL_MS;
    this.maxSessionsPerIp = options.maxSessionsPerIp ?? DEFAULT_MAX_SESSIONS_PER_IP;
    this.onExpire = options.onExpire;
  }

  async get(key: string): Promise<T | undefined> {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    const now = Date.now();
    if (now >= entry.expiresAt || now - entry.createdAt >= this.maxAbsoluteTtlMs) {
      this.removeInternal(key, entry, true);
      return undefined;
    }

    // LRU promotion: move accessed key to the tail
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  async set(key: string, value: T, ttlMs?: number, ip?: string): Promise<boolean> {
    const now = Date.now();
    const effectiveTtl = Math.min(ttlMs ?? this.defaultTtlMs, this.maxAbsoluteTtlMs);
    const existing = this.entries.get(key);

    if (existing) {
      const createdAt = existing.createdAt;
      const maxExpiry = createdAt + this.maxAbsoluteTtlMs;
      this.entries.delete(key);
      this.entries.set(key, {
        value,
        createdAt,
        expiresAt: Math.min(now + effectiveTtl, maxExpiry),
        ip: ip ?? existing.ip,
      });
      return true;
    }

    // Enforce per-IP session cap to prevent session exhaustion attacks
    if (ip) {
      const count = this.ipCounts.get(ip) ?? 0;
      if (count >= this.maxSessionsPerIp) {
        return false;
      }
    }

    // Evict least-recently-used entry if at capacity
    if (this.entries.size >= this.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = this.entries.get(oldestKey);
        if (oldest) this.removeInternal(oldestKey, oldest, true);
      }
    }

    this.entries.set(key, {
      value,
      createdAt: now,
      expiresAt: now + effectiveTtl,
      ip,
    });

    if (ip) {
      this.ipCounts.set(ip, (this.ipCounts.get(ip) ?? 0) + 1);
    }

    return true;
  }

  async delete(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (entry) this.removeInternal(key, entry, false);
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== undefined;
  }

  async size(): Promise<number> {
    this.pruneExpired();
    return this.entries.size;
  }

  async clear(): Promise<void> {
    this.entries.clear();
    this.ipCounts.clear();
  }

  private removeInternal(key: string, entry: StoredEntry<T>, expired: boolean): void {
    this.entries.delete(key);
    if (entry.ip) {
      const next = (this.ipCounts.get(entry.ip) ?? 1) - 1;
      if (next <= 0) this.ipCounts.delete(entry.ip);
      else this.ipCounts.set(entry.ip, next);
    }
    if (expired) this.onExpire?.(key);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt || now - entry.createdAt >= this.maxAbsoluteTtlMs) {
        this.removeInternal(key, entry, true);
      }
    }
  }
}

/**
 * Minimal Redis client contract compatible with ioredis, node-redis, and Upstash.
 */
export interface RedisSessionClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  exists(key: string): Promise<number>;
}

export interface RedisSessionStoreOptions {
  prefix?: string;
  defaultTtlMs?: number;
  fallback?: InMemorySessionStore<unknown>;
  onFallback?: (operation: string, err: unknown) => void;
}

/**
 * Cluster-ready Redis session store with automatic failover to in-memory store
 * if Redis encounters connection or command errors.
 */
export class RedisSessionStore<T> implements SessionStore<T> {
  private readonly client: RedisSessionClient;
  private readonly prefix: string;
  private readonly defaultTtlMs: number;
  private readonly fallback: InMemorySessionStore<T>;
  private readonly onFallback?: (operation: string, err: unknown) => void;

  constructor(client: RedisSessionClient, options: RedisSessionStoreOptions = {}) {
    this.client = client;
    this.prefix = options.prefix ?? 'phantomwall:sess:';
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS;
    this.fallback = (options.fallback as InMemorySessionStore<T>) ?? new InMemorySessionStore<T>();
    this.onFallback = options.onFallback;
  }

  async get(key: string): Promise<T | undefined> {
    try {
      const raw = await this.client.get(`${this.prefix}${key}`);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch (err) {
      this.onFallback?.('get', err);
      return this.fallback.get(key);
    }
  }

  async set(key: string, value: T, ttlMs?: number, ip?: string): Promise<boolean> {
    const ttl = ttlMs ?? this.defaultTtlMs;
    try {
      await this.client.set(`${this.prefix}${key}`, JSON.stringify(value), 'PX', ttl);
      return true;
    } catch (err) {
      this.onFallback?.('set', err);
      return this.fallback.set(key, value, ttl, ip);
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.del(`${this.prefix}${key}`);
    } catch (err) {
      this.onFallback?.('delete', err);
    }
    await this.fallback.delete(key);
  }

  async has(key: string): Promise<boolean> {
    try {
      return (await this.client.exists(`${this.prefix}${key}`)) > 0;
    } catch (err) {
      this.onFallback?.('has', err);
      return this.fallback.has(key);
    }
  }

  async size(): Promise<number> {
    return this.fallback.size();
  }

  async clear(): Promise<void> {
    await this.fallback.clear();
  }
}

export interface RedisLockClient {
  set(key: string, value: string, mode: 'PX', ttlMs: number, nx: 'NX'): Promise<unknown>;
  del(key: string): Promise<unknown>;
  get(key: string): Promise<string | null>;
}

/**
 * Lightweight Redis SET NX PX distributed lock helper for atomic read-modify-write
 * session updates across clustered instances.
 */
export async function withDistributedLock<R>(
  client: RedisLockClient,
  lockKey: string,
  fn: () => Promise<R>,
  options: { ttlMs?: number; retries?: number; retryDelayMs?: number } = {},
): Promise<R> {
  const ttlMs = options.ttlMs ?? 5_000;
  const retries = options.retries ?? 5;
  const retryDelayMs = options.retryDelayMs ?? 25;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const fullKey = `phantomwall:lock:${lockKey}`;

  let acquired = false;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await client.set(fullKey, token, 'PX', ttlMs, 'NX');
    if (res === 'OK' || res === true) {
      acquired = true;
      break;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, retryDelayMs));
    }
  }

  if (!acquired) {
    throw new Error(`Failed to acquire distributed lock for ${lockKey}`);
  }

  try {
    return await fn();
  } finally {
    try {
      const current = await client.get(fullKey);
      if (current === token) {
        await client.del(fullKey);
      }
    } catch {
      // Lock will auto-expire via PX TTL
    }
  }
}

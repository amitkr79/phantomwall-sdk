import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  InMemorySessionStore,
  RedisSessionStore,
  withDistributedLock,
  type RedisSessionClient,
  type RedisLockClient,
} from './session-store';

describe('InMemorySessionStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('evicts the least-recently-used entry when maxSize is reached', async () => {
    const expired: string[] = [];
    const store = new InMemorySessionStore<{ score: number }>({
      maxSize: 2,
      onExpire: (k) => expired.push(k),
    });

    await store.set('s1', { score: 10 });
    await store.set('s2', { score: 20 });
    // Access s1 so s2 becomes LRU
    expect(await store.get('s1')).toEqual({ score: 10 });
    await store.set('s3', { score: 30 });

    expect(await store.has('s2')).toBe(false);
    expect(await store.has('s1')).toBe(true);
    expect(await store.has('s3')).toBe(true);
    expect(expired).toContain('s2');
  });

  it('enforces inactive TTL and absolute max TTL', async () => {
    const store = new InMemorySessionStore<string>({
      defaultTtlMs: 5_000,
      maxAbsoluteTtlMs: 12_000,
    });

    await store.set('s1', 'alive');
    vi.advanceTimersByTime(4_000);
    await store.set('s1', 'refreshed'); // extends inactive TTL, not absolute
    vi.advanceTimersByTime(4_000);
    expect(await store.get('s1')).toBe('refreshed');

    vi.advanceTimersByTime(5_000); // past 12s absolute cap
    expect(await store.get('s1')).toBeUndefined();
  });

  it('enforces maxSessionsPerIp cap against exhaustion attacks', async () => {
    const store = new InMemorySessionStore<number>({ maxSessionsPerIp: 2 });
    expect(await store.set('a', 1, 60_000, '198.51.100.1')).toBe(true);
    expect(await store.set('b', 2, 60_000, '198.51.100.1')).toBe(true);
    expect(await store.set('c', 3, 60_000, '198.51.100.1')).toBe(false);
    expect(await store.set('d', 4, 60_000, '198.51.100.2')).toBe(true);

    await store.delete('a');
    expect(await store.set('c', 3, 60_000, '198.51.100.1')).toBe(true);
  });
});

describe('RedisSessionStore', () => {
  it('reads/writes through Redis and automatically fails over to in-memory on errors', async () => {
    const backing = new Map<string, string>();
    let down = false;
    const fallbacks: string[] = [];

    const mockRedis: RedisSessionClient = {
      async get(key) {
        if (down) throw new Error('ECONNREFUSED');
        return backing.get(key) ?? null;
      },
      async set(key, value) {
        if (down) throw new Error('ECONNREFUSED');
        backing.set(key, value);
      },
      async del(key) {
        if (down) throw new Error('ECONNREFUSED');
        backing.delete(key);
      },
      async exists(key) {
        if (down) throw new Error('ECONNREFUSED');
        return backing.has(key) ? 1 : 0;
      },
    };

    const store = new RedisSessionStore<{ id: string }>(mockRedis, {
      onFallback: (op) => fallbacks.push(op),
    });

    await store.set('s1', { id: 'from-redis' });
    expect(await store.get('s1')).toEqual({ id: 'from-redis' });
    expect(fallbacks).toHaveLength(0);

    // Simulate Redis outage → graceful fallback to in-memory
    down = true;
    await store.set('s2', { id: 'from-fallback' });
    expect(await store.get('s2')).toEqual({ id: 'from-fallback' });
    expect(fallbacks).toEqual(['set', 'get']);
  });
});

describe('withDistributedLock', () => {
  it('acquires an exclusive Redis lock and releases it after completion', async () => {
    const store = new Map<string, string>();
    const lockClient: RedisLockClient = {
      async set(key, value, _mode, _ttl, nx) {
        if (nx === 'NX' && store.has(key)) return null;
        store.set(key, value);
        return 'OK';
      },
      async get(key) {
        return store.get(key) ?? null;
      },
      async del(key) {
        store.delete(key);
      },
    };

    const result = await withDistributedLock(lockClient, 'sess-1', async () => {
      expect(store.has('phantomwall:lock:sess-1')).toBe(true);
      return 42;
    });
    expect(result).toBe(42);
    expect(store.has('phantomwall:lock:sess-1')).toBe(false);
  });
});

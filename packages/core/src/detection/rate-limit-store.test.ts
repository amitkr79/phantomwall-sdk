import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { InMemoryRateLimitStore, RedisRateLimitStore, type RedisLikeClient } from './rate-limit-store';

describe('InMemoryRateLimitStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('increments counts within the active window', async () => {
    const store = new InMemoryRateLimitStore();
    expect(await store.increment('ip:1', 10_000)).toBe(1);
    expect(await store.increment('ip:1', 10_000)).toBe(2);
    expect(await store.getCount('ip:1', 10_000)).toBe(2);
  });

  it('resets counts once the window expires', async () => {
    const store = new InMemoryRateLimitStore();
    await store.increment('ip:1', 5_000);
    await store.increment('ip:1', 5_000);

    vi.advanceTimersByTime(6_000);

    expect(await store.getCount('ip:1', 5_000)).toBe(0);
    expect(await store.increment('ip:1', 5_000)).toBe(1);
  });

  it('clears a key on reset', async () => {
    const store = new InMemoryRateLimitStore();
    await store.increment('ip:1', 10_000);
    await store.reset('ip:1');
    expect(await store.getCount('ip:1', 10_000)).toBe(0);
  });
});

describe('RedisRateLimitStore', () => {
  it('uses namespaced keys and sets expiry on first increment', async () => {
    const data = new Map<string, string>();
    const expiries: Array<[string, number]> = [];
    const mockRedis: RedisLikeClient = {
      async incr(key) {
        const next = (parseInt(data.get(key) ?? '0', 10) || 0) + 1;
        data.set(key, String(next));
        return next;
      },
      async pexpire(key, ms) {
        expiries.push([key, ms]);
      },
      async get(key) {
        return data.get(key) ?? null;
      },
      async del(key) {
        data.delete(key);
      },
    };

    const store = new RedisRateLimitStore(mockRedis, 'pw:test:');
    expect(await store.increment('ip:2', 60_000)).toBe(1);
    expect(await store.increment('ip:2', 60_000)).toBe(2);
    expect(expiries).toEqual([['pw:test:ip:2', 60_000]]);
    expect(await store.getCount('ip:2', 60_000)).toBe(2);

    await store.reset('ip:2');
    expect(await store.getCount('ip:2', 60_000)).toBe(0);
  });
});

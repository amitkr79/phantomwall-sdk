import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { SlidingWindowLimiter } from './sliding-window';

describe('SlidingWindowLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows requests under the limit', () => {
    const limiter = new SlidingWindowLimiter(10, 60_000);
    expect(limiter.allow('key1')).toBe(true);
    expect(limiter.allow('key1')).toBe(true);
  });

  it('denies requests at the limit', () => {
    const limiter = new SlidingWindowLimiter(3, 60_000);
    expect(limiter.allow('key1')).toBe(true);
    expect(limiter.allow('key1')).toBe(true);
    expect(limiter.allow('key1')).toBe(true);
    expect(limiter.allow('key1')).toBe(false);
  });

  it('tracks count correctly', () => {
    const limiter = new SlidingWindowLimiter(10, 60_000);
    limiter.allow('key1');
    limiter.allow('key1');
    limiter.allow('key1');
    expect(limiter.getCount('key1')).toBeGreaterThanOrEqual(2);
  });

  it('returns correct remaining count', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    limiter.allow('key1');
    limiter.allow('key1');
    expect(limiter.remaining('key1')).toBeLessThanOrEqual(4);
  });

  it('reset clears a key', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000);
    limiter.allow('key1');
    limiter.allow('key1');
    limiter.reset('key1');
    expect(limiter.getCount('key1')).toBe(0);
  });

  it('keys are independent', () => {
    const limiter = new SlidingWindowLimiter(2, 60_000);
    limiter.allow('a');
    limiter.allow('a');
    expect(limiter.allow('a')).toBe(false);
    expect(limiter.allow('b')).toBe(true);
  });

  it('requests expire after window passes', () => {
    const limiter = new SlidingWindowLimiter(3, 10_000, 5);
    limiter.allow('key1');
    limiter.allow('key1');
    limiter.allow('key1');
    expect(limiter.allow('key1')).toBe(false);

    vi.advanceTimersByTime(11_000);

    expect(limiter.allow('key1')).toBe(true);
  });

  it('bounds entries via maxEntries LRU eviction', () => {
    const limiter = new SlidingWindowLimiter(5, 60_000, 6, 3);
    limiter.allow('a');
    limiter.allow('b');
    limiter.allow('c');
    expect(limiter.size).toBe(3);

    // Accessing 'a' promotes it; adding 'd' must evict 'b' (LRU)
    limiter.allow('a');
    limiter.allow('d');
    expect(limiter.size).toBe(3);
    expect(limiter.getCount('b')).toBe(0);
    expect(limiter.getCount('a')).toBeGreaterThanOrEqual(2);
    expect(limiter.getCount('d')).toBeGreaterThanOrEqual(1);
  });
});

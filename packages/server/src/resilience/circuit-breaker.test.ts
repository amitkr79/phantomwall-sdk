import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CircuitBreaker, withTimeout, validateMiddlewareConfig } from './circuit-breaker';

describe('CircuitBreaker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('trips when error rate exceeds threshold and auto-recovers after cooldown', () => {
    let opened = 0;
    let closed = 0;
    const breaker = new CircuitBreaker({
      errorThreshold: 0.2,
      minRequests: 5,
      cooldownMs: 10_000,
      onOpen: () => opened++,
      onClose: () => closed++,
    });

    breaker.recordSuccess();
    breaker.recordSuccess();
    breaker.recordSuccess();
    breaker.recordSuccess();
    expect(breaker.isOpen()).toBe(false);

    breaker.recordFailure(); // 1/5 = 20% → trips
    expect(breaker.isOpen()).toBe(true);
    expect(opened).toBe(1);

    vi.advanceTimersByTime(10_500);
    expect(breaker.isOpen()).toBe(false);
    expect(closed).toBe(1);
  });
});

describe('withTimeout', () => {
  it('resolves values before timeout and reports timedOut when exceeded', async () => {
    const fast = await withTimeout(Promise.resolve('ok'), 50);
    expect(fast).toEqual({ timedOut: false, value: 'ok' });

    const slow = await withTimeout(new Promise((r) => setTimeout(() => r('late'), 80)), 10);
    expect(slow).toEqual({ timedOut: true });
  });
});

describe('validateMiddlewareConfig', () => {
  it('rejects invalid timeouts, limits, and unordered thresholds', () => {
    expect(() => validateMiddlewareConfig({ detectionTimeoutMs: 0 })).toThrow();
    expect(() => validateMiddlewareConfig({ rateLimitMax: -1 })).toThrow();
    expect(() =>
      validateMiddlewareConfig({ thresholds: { challengeAt: 80, degradeAt: 40, poisonAt: 75, blockAt: 90 } }),
    ).toThrow();
    expect(() =>
      validateMiddlewareConfig({
        detectionTimeoutMs: 10,
        rateLimitMax: 100,
        thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
      }),
    ).not.toThrow();
  });
});

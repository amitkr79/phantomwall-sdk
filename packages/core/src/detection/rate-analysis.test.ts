import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { analyzeRate, trackRequest, cleanupSession, setRatePolicies } from './rate-analysis';
import type { PhantomwallSession } from '../types';

function makeSession(id: string): PhantomwallSession {
  return {
    id,
    ip: '1.2.3.4',
    userAgent: 'test',
    startedAt: Date.now(),
    lastActivityAt: Date.now(),
    requestCount: 0,
    score: 0,
    signals: [],
    interactionProofs: [],
    shapeshiftSeed: 'seed',
    watermarkSeed: 'wseed',
  };
}

describe('rate-analysis', () => {
  beforeEach(() => {
    setRatePolicies([]);
  });

  afterEach(() => {
    cleanupSession('rate-test-1');
    cleanupSession('rate-test-2');
    cleanupSession('rate-test-seq');
    cleanupSession('rate-test-entropy');
    cleanupSession('rate-test-timing');
    cleanupSession('rate-test-policy');
  });

  it('returns null with fewer than 5 tracked requests', () => {
    const session = makeSession('rate-test-1');
    trackRequest('rate-test-1', '/page');
    trackRequest('rate-test-1', '/page');
    trackRequest('rate-test-1', '/page');
    const result = analyzeRate(session);
    expect(result).toBeNull();
  });

  it('detects high request rate', () => {
    const session = makeSession('rate-test-2');
    for (let i = 0; i < 100; i++) {
      trackRequest('rate-test-2', `/page/${i % 10}`);
    }
    const result = analyzeRate(session);
    expect(result).not.toBeNull();
    expect(result!.source).toBe('rate:composite');
  });

  it('detects low path entropy', () => {
    const session = makeSession('rate-test-entropy');
    for (let i = 0; i < 20; i++) {
      trackRequest('rate-test-entropy', '/same-page');
    }
    const result = analyzeRate(session);
    expect(result).not.toBeNull();
    const signals = (result!.value as Record<string, unknown>).signals as Array<{ key: string }>;
    expect(signals.some(s => s.key === 'low_path_entropy')).toBe(true);
  });

  it('detects sequential access patterns', () => {
    const session = makeSession('rate-test-seq');
    for (let i = 1; i <= 20; i++) {
      trackRequest('rate-test-seq', `/page/${i}`);
    }
    const result = analyzeRate(session);
    expect(result).not.toBeNull();
    const signals = (result!.value as Record<string, unknown>).signals as Array<{ key: string }>;
    expect(signals.some(s => s.key === 'sequential_access')).toBe(true);
  });

  it('detects metronomic timing', () => {
    const session = makeSession('rate-test-timing');
    let now = 1000000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    for (let i = 0; i < 20; i++) {
      trackRequest('rate-test-timing', `/p/${i % 5}`);
      now += 100; // exactly 100ms apart
    }

    const result = analyzeRate(session);
    vi.restoreAllMocks();

    expect(result).not.toBeNull();
    const signals = (result!.value as Record<string, unknown>).signals as Array<{ key: string }>;
    expect(signals.some(s => s.key === 'metronomic_timing')).toBe(true);
  });

  it('cleanupSession clears state', () => {
    const session = makeSession('rate-test-1');
    for (let i = 0; i < 10; i++) {
      trackRequest('rate-test-1', '/page');
    }
    cleanupSession('rate-test-1');
    const result = analyzeRate(session);
    expect(result).toBeNull();
  });

  it('respects rate policies', () => {
    setRatePolicies([{ pattern: '/api/*', maxPerMinute: 5, maxPerHour: 50 }]);
    const session = makeSession('rate-test-policy');
    for (let i = 0; i < 20; i++) {
      trackRequest('rate-test-policy', '/api/data');
    }
    const result = analyzeRate(session);
    expect(result).not.toBeNull();
    const signals = (result!.value as Record<string, unknown>).signals as Array<{ key: string }>;
    expect(signals.some(s => s.key.startsWith('policy_rpm:'))).toBe(true);
  });
});

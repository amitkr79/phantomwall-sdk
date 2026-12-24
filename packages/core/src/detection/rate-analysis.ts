import type { PhantomwallSession, ThreatSignal } from '../types';
import { RingBuffer } from '../utils/ring-buffer';

interface RatePolicy {
  pattern: string;
  maxPerMinute: number;
  maxPerHour: number;
}

interface TimeBucket {
  windowStart: number;
  count: number;
}

interface SessionRateState {
  minuteBuckets: Map<string, TimeBucket[]>;
  hourBuckets: Map<string, TimeBucket[]>;
  globalMinute: TimeBucket[];
  globalHour: TimeBucket[];
  paths: RingBuffer<string>;
  timestamps: RingBuffer<number>;
  lastCleanup: number;
}

const MINUTE_BUCKET_MS = 5_000;
const HOUR_BUCKET_MS = 60_000;
const MINUTE_BUCKETS = 12;
const HOUR_BUCKETS = 60;
const PATH_BUFFER_SIZE = 500;
const TIMESTAMP_BUFFER_SIZE = 500;
const DEFAULT_MAX_PER_MINUTE = 60;
const DEFAULT_MAX_PER_HOUR = 600;

const sessionStates = new Map<string, SessionRateState>();
let ratePolicies: RatePolicy[] = [];

export function setRatePolicies(policies: RatePolicy[]): void {
  ratePolicies = policies;
}

function getOrCreateState(sessionId: string): SessionRateState {
  let state = sessionStates.get(sessionId);
  if (!state) {
    state = {
      minuteBuckets: new Map(),
      hourBuckets: new Map(),
      globalMinute: [],
      globalHour: [],
      paths: new RingBuffer(PATH_BUFFER_SIZE),
      timestamps: new RingBuffer(TIMESTAMP_BUFFER_SIZE),
      lastCleanup: Date.now(),
    };
    sessionStates.set(sessionId, state);
  }
  return state;
}

function incrementBuckets(
  buckets: TimeBucket[],
  now: number,
  bucketSize: number,
  maxBuckets: number,
): void {
  const windowStart = Math.floor(now / bucketSize) * bucketSize;
  const last = buckets[buckets.length - 1];
  if (last && last.windowStart === windowStart) {
    last.count++;
  } else {
    buckets.push({ windowStart, count: 1 });
    if (buckets.length > maxBuckets) {
      buckets.splice(0, buckets.length - maxBuckets);
    }
  }
}

function countInWindow(buckets: TimeBucket[], now: number, windowMs: number): number {
  const cutoff = now - windowMs;
  let total = 0;
  for (let i = buckets.length - 1; i >= 0; i--) {
    if (buckets[i]!.windowStart < cutoff) break;
    total += buckets[i]!.count;
  }
  return total;
}

export function trackRequest(sessionId: string, path: string): void {
  const state = getOrCreateState(sessionId);
  const now = Date.now();

  state.paths.push(path);
  state.timestamps.push(now);

  incrementBuckets(state.globalMinute, now, MINUTE_BUCKET_MS, MINUTE_BUCKETS);
  incrementBuckets(state.globalHour, now, HOUR_BUCKET_MS, HOUR_BUCKETS);

  const matchingPolicy = findPolicy(path);
  if (matchingPolicy) {
    const key = matchingPolicy.pattern;
    if (!state.minuteBuckets.has(key)) state.minuteBuckets.set(key, []);
    if (!state.hourBuckets.has(key)) state.hourBuckets.set(key, []);
    incrementBuckets(state.minuteBuckets.get(key)!, now, MINUTE_BUCKET_MS, MINUTE_BUCKETS);
    incrementBuckets(state.hourBuckets.get(key)!, now, HOUR_BUCKET_MS, HOUR_BUCKETS);
  }
}

function findPolicy(path: string): RatePolicy | null {
  for (const policy of ratePolicies) {
    if (pathMatchesPattern(path, policy.pattern)) return policy;
  }
  return null;
}

function pathMatchesPattern(path: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) {
    return path.startsWith(pattern.slice(0, -1));
  }
  return path === pattern;
}

export function analyzeRate(session: PhantomwallSession): ThreatSignal | null {
  const state = sessionStates.get(session.id);
  if (!state || state.timestamps.size < 5) return null;

  const now = Date.now();
  const signals: Array<{ key: string; score: number }> = [];

  const rpm = countInWindow(state.globalMinute, now, 60_000);
  const rph = countInWindow(state.globalHour, now, 3_600_000);

  if (rpm > DEFAULT_MAX_PER_MINUTE) {
    signals.push({ key: 'high_rpm', score: Math.min(1, rpm / (DEFAULT_MAX_PER_MINUTE * 2)) });
  } else if (rpm > DEFAULT_MAX_PER_MINUTE * 0.5) {
    signals.push({ key: 'elevated_rpm', score: 0.4 });
  }

  if (rph > DEFAULT_MAX_PER_HOUR) {
    signals.push({ key: 'high_rph', score: Math.min(1, rph / (DEFAULT_MAX_PER_HOUR * 2)) });
  }

  for (const policy of ratePolicies) {
    const key = policy.pattern;
    const minBuckets = state.minuteBuckets.get(key);
    const hourBuckets = state.hourBuckets.get(key);
    if (minBuckets) {
      const count = countInWindow(minBuckets, now, 60_000);
      if (count > policy.maxPerMinute) {
        signals.push({
          key: `policy_rpm:${key}`,
          score: Math.min(1, count / (policy.maxPerMinute * 2)),
        });
      }
    }
    if (hourBuckets) {
      const count = countInWindow(hourBuckets, now, 3_600_000);
      if (count > policy.maxPerHour) {
        signals.push({
          key: `policy_rph:${key}`,
          score: Math.min(1, count / (policy.maxPerHour * 2)),
        });
      }
    }
  }

  const paths = state.paths.toArray();
  const pathEntropy = computePathEntropy(paths);
  if (pathEntropy < 1.5 && paths.length > 10) {
    signals.push({ key: 'low_path_entropy', score: 0.6 });
  }

  const sequentialScore = detectSequentialAccess(paths);
  if (sequentialScore > 0.5) {
    signals.push({ key: 'sequential_access', score: sequentialScore });
  }

  const timestamps = state.timestamps.toArray();
  const timingRegularity = computeTimingRegularity(timestamps);
  if (timingRegularity > 0.7) {
    signals.push({ key: 'metronomic_timing', score: timingRegularity });
  }

  if (signals.length === 0) return null;

  return {
    source: 'rate:composite',
    weight: 0.6,
    confidence: Math.min(0.85, state.timestamps.size / 100),
    value: { rpm, rph, pathEntropy, signals },
    timestamp: Date.now(),
  };
}

function computePathEntropy(paths: string[]): number {
  if (paths.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const p of paths) {
    freq.set(p, (freq.get(p) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / paths.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function detectSequentialAccess(paths: string[]): number {
  const numbers = paths
    .map(p => {
      const match = p.match(/(\d+)/);
      return match ? parseInt(match[1]!, 10) : null;
    })
    .filter((n): n is number => n !== null);

  if (numbers.length < 3) return 0;

  let sequential = 0;
  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] === numbers[i - 1]! + 1) sequential++;
  }
  return sequential / (numbers.length - 1);
}

function computeTimingRegularity(timestamps: number[]): number {
  if (timestamps.length < 5) return 0;

  const intervals: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    intervals.push(timestamps[i]! - timestamps[i - 1]!);
  }

  const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (mean === 0) return 1;

  const cv = Math.sqrt(
    intervals.reduce((sum, v) => sum + (v - mean) ** 2, 0) / intervals.length,
  ) / mean;

  return Math.max(0, 1 - cv);
}

export function cleanupSession(sessionId: string): void {
  sessionStates.delete(sessionId);
}

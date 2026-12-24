export interface CircuitBreakerOptions {
  /** Error rate ratio (0..1) that trips the breaker. Default: 0.05 (5%). */
  errorThreshold?: number;
  /** Minimum requests in window before tripping. Default: 20. */
  minRequests?: number;
  /** Sliding window length in ms. Default: 60,000 (60s). */
  windowMs?: number;
  /** Cooldown before auto-resetting to closed/half-open. Default: 30,000 (30s). */
  cooldownMs?: number;
  /** Callbacks on state transitions. */
  onOpen?: (errorRate: number) => void;
  onClose?: () => void;
}

interface Outcome {
  timestamp: number;
  error: boolean;
}

/**
 * Sliding-window error-rate circuit breaker that fails open so SDK errors
 * never block legitimate visitor traffic.
 */
export class CircuitBreaker {
  private readonly errorThreshold: number;
  private readonly minRequests: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly onOpen?: (errorRate: number) => void;
  private readonly onClose?: () => void;
  private readonly outcomes: Outcome[] = [];
  private openedAt: number | null = null;

  constructor(options: CircuitBreakerOptions = {}) {
    this.errorThreshold = options.errorThreshold ?? 0.05;
    this.minRequests = options.minRequests ?? 20;
    this.windowMs = options.windowMs ?? 60_000;
    this.cooldownMs = options.cooldownMs ?? 30_000;
    this.onOpen = options.onOpen;
    this.onClose = options.onClose;
  }

  isOpen(): boolean {
    if (this.openedAt === null) return false;
    if (Date.now() - this.openedAt >= this.cooldownMs) {
      this.openedAt = null;
      this.outcomes.length = 0;
      this.onClose?.();
      return false;
    }
    return true;
  }

  recordSuccess(): void {
    this.record(false);
  }

  recordFailure(): void {
    this.record(true);
  }

  getErrorRate(): number {
    this.prune();
    if (this.outcomes.length === 0) return 0;
    let errors = 0;
    for (const o of this.outcomes) {
      if (o.error) errors++;
    }
    return errors / this.outcomes.length;
  }

  private record(isError: boolean): void {
    const now = Date.now();
    this.outcomes.push({ timestamp: now, error: isError });
    this.prune(now);

    if (this.openedAt === null && this.outcomes.length >= this.minRequests) {
      const rate = this.getErrorRate();
      if (rate >= this.errorThreshold) {
        this.openedAt = now;
        this.onOpen?.(rate);
      }
    }
  }

  private prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    let drop = 0;
    while (drop < this.outcomes.length && this.outcomes[drop]!.timestamp < cutoff) {
      drop++;
    }
    if (drop > 0) this.outcomes.splice(0, drop);
  }
}

/**
 * Runs a promise with a strict deadline and clears the timer on completion
 * to prevent handle leaks under high throughput.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true as const }), timeoutMs);
      }),
    ]);
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface ValidatableOptions {
  detectionTimeoutMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  thresholds?: {
    challengeAt?: number;
    degradeAt?: number;
    poisonAt?: number;
    blockAt?: number;
  };
}

/**
 * Fail-fast startup validator so misconfigurations throw clear errors at boot.
 */
export function validateMiddlewareConfig(options: ValidatableOptions): void {
  if (options.detectionTimeoutMs !== undefined && options.detectionTimeoutMs <= 0) {
    throw new Error('detectionTimeoutMs must be a positive number');
  }
  if (options.rateLimitMax !== undefined && options.rateLimitMax <= 0) {
    throw new Error('rateLimitMax must be a positive number');
  }
  if (options.rateLimitWindowMs !== undefined && options.rateLimitWindowMs <= 0) {
    throw new Error('rateLimitWindowMs must be a positive number');
  }
  if (options.thresholds) {
    const { challengeAt, degradeAt, poisonAt, blockAt } = options.thresholds;
    const values = [challengeAt, degradeAt, poisonAt, blockAt].filter((v): v is number => v !== undefined);
    for (const v of values) {
      if (v < 0 || v > 100) {
        throw new Error(`Threshold value ${v} must be between 0 and 100`);
      }
    }
    if (
      challengeAt !== undefined &&
      degradeAt !== undefined &&
      poisonAt !== undefined &&
      blockAt !== undefined &&
      !(challengeAt <= degradeAt && degradeAt <= poisonAt && poisonAt <= blockAt)
    ) {
      throw new Error('Thresholds must be ordered: challengeAt <= degradeAt <= poisonAt <= blockAt');
    }
  }
}

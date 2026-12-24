export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';
export type LogFormat = 'json' | 'text';

export interface StructuredLogEntry {
  timestamp: string;
  level: Exclude<LogLevel, 'silent'>;
  message: string;
  sessionId?: string;
  requestId?: string;
  action?: string;
  latencyMs?: number;
  score?: number;
  signals?: string[];
  meta?: Record<string, unknown>;
}

export interface LoggerOptions {
  level?: LogLevel;
  format?: LogFormat;
  sink?: (line: string, entry: StructuredLogEntry) => void;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

export class StructuredLogger {
  private readonly minLevel: number;
  private readonly format: LogFormat;
  private readonly sink: (line: string, entry: StructuredLogEntry) => void;

  constructor(options: LoggerOptions = {}) {
    this.minLevel = LEVEL_ORDER[options.level ?? 'info'];
    this.format = options.format ?? 'json';
    this.sink = options.sink ?? ((line) => console.log(line));
  }

  log(
    level: Exclude<LogLevel, 'silent'>,
    message: string,
    fields?: Omit<StructuredLogEntry, 'timestamp' | 'level' | 'message'>,
  ): void {
    if (LEVEL_ORDER[level] < this.minLevel) return;

    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...fields,
    };

    const line =
      this.format === 'json'
        ? JSON.stringify(entry)
        : `[${entry.timestamp}] ${level.toUpperCase()} ${message}` +
          (entry.action ? ` action=${entry.action}` : '') +
          (entry.score !== undefined ? ` score=${entry.score}` : '') +
          (entry.latencyMs !== undefined ? ` latency=${entry.latencyMs.toFixed(2)}ms` : '');

    this.sink(line, entry);
  }

  debug(message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'level' | 'message'>): void {
    this.log('debug', message, fields);
  }

  info(message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'level' | 'message'>): void {
    this.log('info', message, fields);
  }

  warn(message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'level' | 'message'>): void {
    this.log('warn', message, fields);
  }

  error(message: string, fields?: Omit<StructuredLogEntry, 'timestamp' | 'level' | 'message'>): void {
    this.log('error', message, fields);
  }
}

const SCORE_BUCKETS = [10, 25, 40, 60, 75, 90, 100];
const LATENCY_BUCKETS = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.1];

/**
 * Lightweight zero-dependency Prometheus metrics collector.
 */
export class MetricsRegistry {
  private totalRequests = 0;
  private readonly actionCounts = new Map<string, number>();
  private readonly scoreBucketCounts = new Array<number>(SCORE_BUCKETS.length).fill(0);
  private scoreSum = 0;
  private scoreCount = 0;
  private readonly latencyBucketCounts = new Array<number>(LATENCY_BUCKETS.length).fill(0);
  private latencySum = 0;
  private latencyCount = 0;
  private errorCount = 0;
  private circuitBreakerOpen = false;

  recordRequest(action: string, score: number, latencyMs: number): void {
    this.totalRequests++;
    this.actionCounts.set(action, (this.actionCounts.get(action) ?? 0) + 1);

    this.scoreSum += score;
    this.scoreCount++;
    for (let i = 0; i < SCORE_BUCKETS.length; i++) {
      if (score <= SCORE_BUCKETS[i]!) this.scoreBucketCounts[i]!++;
    }

    const latencySec = latencyMs / 1000;
    this.latencySum += latencySec;
    this.latencyCount++;
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      if (latencySec <= LATENCY_BUCKETS[i]!) this.latencyBucketCounts[i]!++;
    }
  }

  recordError(): void {
    this.errorCount++;
  }

  setCircuitBreakerOpen(open: boolean): void {
    this.circuitBreakerOpen = open;
  }

  toPrometheusText(activeSessions: number): string {
    const lines: string[] = [
      '# HELP phantomwall_requests_total Total requests evaluated by Phantomwall.',
      '# TYPE phantomwall_requests_total counter',
      `phantomwall_requests_total ${this.totalRequests}`,
      '',
      '# HELP phantomwall_errors_total Total detection pipeline errors.',
      '# TYPE phantomwall_errors_total counter',
      `phantomwall_errors_total ${this.errorCount}`,
      '',
      '# HELP phantomwall_active_sessions Current active sessions.',
      '# TYPE phantomwall_active_sessions gauge',
      `phantomwall_active_sessions ${activeSessions}`,
      '',
      '# HELP phantomwall_circuit_breaker_open Whether the circuit breaker is open (1) or closed (0).',
      '# TYPE phantomwall_circuit_breaker_open gauge',
      `phantomwall_circuit_breaker_open ${this.circuitBreakerOpen ? 1 : 0}`,
      '',
      '# HELP phantomwall_action_total Requests grouped by decision action.',
      '# TYPE phantomwall_action_total counter',
    ];

    for (const [action, count] of this.actionCounts) {
      lines.push(`phantomwall_action_total{action="${action}"} ${count}`);
    }

    lines.push(
      '',
      '# HELP phantomwall_threat_score_histogram Threat score distribution (0-100).',
      '# TYPE phantomwall_threat_score_histogram histogram',
    );
    for (let i = 0; i < SCORE_BUCKETS.length; i++) {
      lines.push(`phantomwall_threat_score_histogram_bucket{le="${SCORE_BUCKETS[i]}"} ${this.scoreBucketCounts[i]}`);
    }
    lines.push(`phantomwall_threat_score_histogram_bucket{le="+Inf"} ${this.scoreCount}`);
    lines.push(`phantomwall_threat_score_histogram_sum ${this.scoreSum}`);
    lines.push(`phantomwall_threat_score_histogram_count ${this.scoreCount}`);

    lines.push(
      '',
      '# HELP phantomwall_detection_latency_seconds Detection pipeline latency in seconds.',
      '# TYPE phantomwall_detection_latency_seconds histogram',
    );
    for (let i = 0; i < LATENCY_BUCKETS.length; i++) {
      lines.push(`phantomwall_detection_latency_seconds_bucket{le="${LATENCY_BUCKETS[i]}"} ${this.latencyBucketCounts[i]}`);
    }
    lines.push(`phantomwall_detection_latency_seconds_bucket{le="+Inf"} ${this.latencyCount}`);
    lines.push(`phantomwall_detection_latency_seconds_sum ${this.latencySum.toFixed(6)}`);
    lines.push(`phantomwall_detection_latency_seconds_count ${this.latencyCount}`);

    return lines.join('\n') + '\n';
  }
}

export type PhantomwallEventName =
  | 'threat'
  | 'block'
  | 'poison'
  | 'challenge'
  | 'shadow_decision'
  | 'agent_authorized'
  | 'session_created'
  | 'session_expired'
  | 'circuit_open'
  | 'circuit_close';

export type PhantomwallEventListener = (payload: Record<string, unknown>) => void;

export class PhantomwallEventBus {
  private readonly listeners = new Map<PhantomwallEventName, Set<PhantomwallEventListener>>();

  on(event: PhantomwallEventName, listener: PhantomwallEventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  }

  emit(event: PhantomwallEventName, payload: Record<string, unknown>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(payload);
      } catch {
        // Listener errors must never crash the request pipeline
      }
    }
  }
}

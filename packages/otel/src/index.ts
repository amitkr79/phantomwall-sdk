/**
 * Minimal structural interfaces compatible with @opentelemetry/api
 * so @phantomwall/otel carries zero mandatory runtime dependencies.
 */
export interface SpanLike {
  setAttribute(key: string, value: string | number | boolean): unknown;
  setStatus?(status: { code: number; message?: string }): unknown;
  recordException?(error: unknown): unknown;
  end(): void;
}

export interface TracerLike {
  startActiveSpan<T>(name: string, fn: (span: SpanLike) => T): T;
}

export interface CounterLike {
  add(value: number, attributes?: Record<string, string | number | boolean>): void;
}

export interface HistogramLike {
  record(value: number, attributes?: Record<string, string | number | boolean>): void;
}

export interface MeterLike {
  createCounter(name: string, options?: { description?: string }): CounterLike;
  createHistogram(name: string, options?: { description?: string; unit?: string }): HistogramLike;
}

export interface OtelOptions {
  tracer?: TracerLike;
  meter?: MeterLike;
}

// OpenTelemetry SpanStatusCode values (per spec)
const STATUS_OK = 1;
const STATUS_ERROR = 2;

export class PhantomwallOtelInstrumentation {
  private readonly tracer?: TracerLike;
  private readonly requestsCounter?: CounterLike;
  private readonly actionsCounter?: CounterLike;
  private readonly scoreHistogram?: HistogramLike;
  private readonly latencyHistogram?: HistogramLike;

  constructor(options: OtelOptions = {}) {
    this.tracer = options.tracer;
    if (options.meter) {
      this.requestsCounter = options.meter.createCounter('phantomwall.requests.total', {
        description: 'Total requests evaluated by Phantomwall',
      });
      this.actionsCounter = options.meter.createCounter('phantomwall.actions.total', {
        description: 'Phantomwall decisions grouped by action',
      });
      this.scoreHistogram = options.meter.createHistogram('phantomwall.threat_score', {
        description: 'Distribution of threat scores (0-100)',
      });
      this.latencyHistogram = options.meter.createHistogram('phantomwall.detection.latency_ms', {
        description: 'Detection pipeline duration in milliseconds',
        unit: 'ms',
      });
    }
  }

  async traceRequest<T>(
    attributes: Record<string, string | number | boolean>,
    fn: (span?: SpanLike) => Promise<T>,
  ): Promise<T> {
    if (!this.tracer) return fn(undefined);

    return this.tracer.startActiveSpan('phantomwall.request', async (span) => {
      for (const [k, v] of Object.entries(attributes)) {
        span.setAttribute(k, v);
      }
      try {
        const result = await fn(span);
        span.setStatus?.({ code: STATUS_OK });
        return result;
      } catch (err) {
        span.recordException?.(err);
        span.setStatus?.({
          code: STATUS_ERROR,
          message: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async traceStage<T>(
    stage: 'detection' | 'scoring' | 'transformation' | 'seo_verify' | 'poi_verify' | 'fragment_deliver',
    attributes: Record<string, string | number | boolean>,
    fn: () => Promise<T> | T,
  ): Promise<T> {
    if (!this.tracer) return await fn();

    return this.tracer.startActiveSpan(`phantomwall.${stage}`, async (span) => {
      for (const [k, v] of Object.entries(attributes)) {
        span.setAttribute(k, v);
      }
      try {
        const result = await fn();
        span.setStatus?.({ code: STATUS_OK });
        return result;
      } catch (err) {
        span.recordException?.(err);
        span.setStatus?.({
          code: STATUS_ERROR,
          message: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  recordMetrics(action: string, score: number, latencyMs: number): void {
    this.requestsCounter?.add(1);
    this.actionsCounter?.add(1, { action });
    this.scoreHistogram?.record(score, { action });
    this.latencyHistogram?.record(latencyMs, { action });
  }
}

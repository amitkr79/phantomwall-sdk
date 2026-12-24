import { describe, it, expect } from 'vitest';
import {
  PhantomwallOtelInstrumentation,
  type TracerLike,
  type MeterLike,
  type SpanLike,
} from './index';

describe('@phantomwall/otel', () => {
  it('creates request and child spans and records OTel metrics cleanly', async () => {
    const spans: Array<{ name: string; attrs: Record<string, unknown>; ended: boolean; status?: number }> = [];
    const counters: Record<string, number> = {};
    const histograms: Array<{ name: string; value: number }> = [];

    const tracer: TracerLike = {
      startActiveSpan(name, fn) {
        const rec = { name, attrs: {} as Record<string, unknown>, ended: false, status: undefined as number | undefined };
        spans.push(rec);
        const span: SpanLike = {
          setAttribute(k, v) {
            rec.attrs[k] = v;
          },
          setStatus(s) {
            rec.status = s.code;
          },
          end() {
            rec.ended = true;
          },
        };
        return fn(span);
      },
    };

    const meter: MeterLike = {
      createCounter(name) {
        return {
          add(v) {
            counters[name] = (counters[name] ?? 0) + v;
          },
        };
      },
      createHistogram(name) {
        return {
          record(value) {
            histograms.push({ name, value });
          },
        };
      },
    };

    const otel = new PhantomwallOtelInstrumentation({ tracer, meter });

    const out = await otel.traceRequest({ 'phantomwall.url': '/products' }, async () => {
      return otel.traceStage('detection', { 'phantomwall.plugin_count': 4 }, () => {
        otel.recordMetrics('challenge', 55, 1.4);
        return 'ok';
      });
    });

    expect(out).toBe('ok');
    expect(spans).toHaveLength(2);
    expect(spans[0]!.name).toBe('phantomwall.request');
    expect(spans[0]!.ended).toBe(true);
    expect(spans[0]!.status).toBe(1);
    expect(spans[1]!.name).toBe('phantomwall.detection');
    expect(spans[1]!.ended).toBe(true);
    expect(counters['phantomwall.requests.total']).toBe(1);
    expect(counters['phantomwall.actions.total']).toBe(1);
    expect(histograms).toEqual([
      { name: 'phantomwall.threat_score', value: 55 },
      { name: 'phantomwall.detection.latency_ms', value: 1.4 },
    ]);
  });

  it('works as a safe no-op when no tracer or meter is configured', async () => {
    const otel = new PhantomwallOtelInstrumentation();
    const res = await otel.traceRequest({}, async () => otel.traceStage('scoring', {}, () => 42));
    otel.recordMetrics('allow', 5, 0.2);
    expect(res).toBe(42);
  });
});

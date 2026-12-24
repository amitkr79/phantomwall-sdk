import { describe, it, expect } from 'vitest';
import { StructuredLogger, MetricsRegistry, PhantomwallEventBus } from './telemetry';

describe('Observability utilities', () => {
  it('emits structured JSON and text logs respecting level', () => {
    const lines: string[] = [];
    const jsonLogger = new StructuredLogger({
      level: 'info',
      format: 'json',
      sink: (line) => lines.push(line),
    });

    jsonLogger.debug('ignored');
    jsonLogger.info('evaluated', { action: 'challenge', score: 52, latencyMs: 1.2 });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as { level: string; action: string; score: number };
    expect(parsed.level).toBe('info');
    expect(parsed.action).toBe('challenge');
    expect(parsed.score).toBe(52);
  });

  it('exposes valid Prometheus metrics exposition text', () => {
    const metrics = new MetricsRegistry();
    metrics.recordRequest('allow', 5, 0.8);
    metrics.recordRequest('block', 95, 2.4);
    metrics.recordError();
    metrics.setCircuitBreakerOpen(false);

    const text = metrics.toPrometheusText(12);
    expect(text).toContain('phantomwall_requests_total 2');
    expect(text).toContain('phantomwall_errors_total 1');
    expect(text).toContain('phantomwall_active_sessions 12');
    expect(text).toContain('phantomwall_action_total{action="allow"} 1');
    expect(text).toContain('phantomwall_action_total{action="block"} 1');
    expect(text).toContain('phantomwall_threat_score_histogram_bucket{le="+Inf"} 2');
    expect(text).toContain('phantomwall_detection_latency_seconds_count 2');
  });

  it('isolates event listener errors without crashing emitters', () => {
    const bus = new PhantomwallEventBus();
    const seen: string[] = [];
    bus.on('threat', () => {
      throw new Error('listener boom');
    });
    const unsub = bus.on('threat', (p) => seen.push(String(p.sessionId)));

    bus.emit('threat', { sessionId: 'abc' });
    expect(seen).toEqual(['abc']);

    unsub();
    bus.emit('threat', { sessionId: 'def' });
    expect(seen).toEqual(['abc']);
  });
});

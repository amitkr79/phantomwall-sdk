# @phantomwall/otel

Zero-dependency OpenTelemetry tracing and metrics integration for Phantomwall. Uses minimal structural TypeScript interfaces (`TracerLike`, `MeterLike`) so you can plug in your existing `@opentelemetry/api` tracer/meter without adding mandatory runtime dependencies.

## Install

```bash
pnpm add @phantomwall/otel
# or
npm install @phantomwall/otel
```

## Quick Start (with `@phantomwall/server`)

Pass `PhantomwallOtelInstrumentation` directly to `PhantomwallMiddleware`:

```ts
import { trace, metrics } from '@opentelemetry/api';
import { PhantomwallMiddleware } from '@phantomwall/server';
import { PhantomwallOtelInstrumentation } from '@phantomwall/otel';

const otel = new PhantomwallOtelInstrumentation({
  tracer: trace.getTracer('my-app'),
  meter: metrics.getMeter('my-app'),
});

const mw = new PhantomwallMiddleware({
  poiSecret: process.env.PHANTOMWALL_POI_SECRET!,
  otel,
});
```

## Emitted Spans & Metrics

### Trace Spans
- `phantomwall.request`
- `phantomwall.detection`
- `phantomwall.scoring`
- `phantomwall.transformation`
- `phantomwall.seo_verify`
- `phantomwall.poi_verify`
- `phantomwall.fragment_deliver`

### Metrics
- `phantomwall.requests.total` (counter)
- `phantomwall.actions.total` (counter, tagged by `action`)
- `phantomwall.threat_score` (histogram, `0-100`)
- `phantomwall.detection.latency_ms` (histogram, `ms`)

## Standalone Usage

```ts
import { PhantomwallOtelInstrumentation } from '@phantomwall/otel';

const otel = new PhantomwallOtelInstrumentation({ tracer, meter });

const result = await otel.traceStage('detection', { 'http.url': '/pricing' }, async () => {
  return await engine.evaluate(req);
});

otel.recordMetrics(result.assessment.decision.action, result.assessment.score, latencyMs);
```

## Links

- Full repo README: https://github.com/amitkr79/phantomwall-sdk#readme
- Live Docs: https://phantomwall-sdk.vercel.app/docs/operations

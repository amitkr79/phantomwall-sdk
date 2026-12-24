# @phantomwall/core

Detection engine, threat scoring, and decision logic for the Phantomwall anti-AI-scraping SDK.

## Install

```bash
pnpm add @phantomwall/core
```

## How It Works

```
Request → Detection Plugins → Threat Signals → Scorer → Decision
                                                          ↓
                                              allow | challenge | degrade
                                              poison | block | monitor
```

Every incoming request passes through multiple detection plugins. Each plugin produces a **ThreatSignal** with a weight (how important this signal type is) and confidence (how certain the plugin is). The scorer aggregates signals using weighted averaging with confidence adjustment and a signal-count multiplier — multiple weak signals compound into a strong assessment.

## Usage

```ts
import { Phantomwall } from '@phantomwall/core';

const phantomwall = new Phantomwall({
  mode: 'hybrid',
  thresholds: {
    challengeAt: 40,
    degradeAt: 60,
    poisonAt: 75,
    blockAt: 90,
  },
});

const result = await phantomwall.evaluate({
  ip: req.ip,
  method: req.method,
  url: req.url,
  headers: req.headers,
});

// result.assessment.score      → 0-100 threat score
// result.assessment.level      → 'none' | 'low' | 'medium' | 'high' | 'critical'
// result.assessment.decision   → { action, reason, confidence, appliedRules }
```

## Built-in Detection Plugins

| Plugin | What it detects | Weight |
|--------|----------------|--------|
| **Behavioral** | Scroll physics, mouse jitter, focus gaps, timing entropy | 0.8 |
| **Fingerprint** | Known AI bot UAs, headless browser signals, header order anomalies | 0.7 |
| **Rate Analysis** | Request frequency, path entropy, sequential access, metronomic timing | 0.6 |
| **TLS Fingerprint** | JA3/JA4 hashes for known bot frameworks | 0.9 |

## Custom Plugins

Implement the `DetectionPlugin` interface to add your own detection logic:

```ts
import type { DetectionPlugin, PhantomwallSession, PhantomwallRequest, ThreatSignal } from '@phantomwall/core';

const myPlugin: DetectionPlugin = {
  name: 'geo-anomaly',
  weight: 0.5,
  async analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null> {
    // Your detection logic here
    // Return null if no threat signal, or a ThreatSignal object
    return {
      source: 'geo-anomaly:datacenter_ip',
      weight: 0.5,
      confidence: 0.8,
      value: { asn: 'AS14061', org: 'DigitalOcean' },
      timestamp: Date.now(),
    };
  },
};

const phantomwall = new Phantomwall();
phantomwall.use(myPlugin);
```

## Decision Thresholds

| Score | Action | Description |
|-------|--------|-------------|
| 0–14 | `allow` | Clean traffic |
| 15–39 | `monitor` | Log and watch |
| 40–59 | `challenge` | Require proof-of-interaction |
| 60–74 | `degrade` | Switch to canvas/fragmented rendering |
| 75–89 | `poison` | Serve adversarial content |
| 90–100 | `block` | Hard block |

All thresholds are configurable.

## Scoring Algorithm

1. Each detection plugin returns a `ThreatSignal` with `weight` and `confidence`
2. Effective weight = `weight * confidence`
3. Signals are combined via weighted average
4. A **signal count multiplier** (`1 + (n-1) * 0.1`, capped at 1.3) boosts the score when multiple independent detectors agree
5. Final score is clamped to 0–100

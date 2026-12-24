# @phantomwall/core — API Reference

The core package contains the detection engine, threat scoring, decision logic, and all shared types.

## Phantomwall Class

The main entry point. Creates a detection engine instance with configuration.

```typescript
import { Phantomwall } from '@phantomwall/core';

const phantomwall = new Phantomwall({
  mode: 'hybrid',
  detection: { behavioral: true, fingerprint: true, rateAnalysis: true, tlsFingerprint: true },
  protection: { domShapeshifting: true, proofOfInteraction: true, watermarking: true, poisoning: false, contentFragments: false },
  thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
});
```

### Methods

#### `evaluate(request: PhantomwallRequest): Promise<PhantomwallMiddlewareResult>`

Evaluates an incoming HTTP request against all enabled detection plugins. Returns a threat assessment with a decision.

```typescript
const result = await phantomwall.evaluate({
  ip: '203.0.113.42',
  method: 'GET',
  url: '/products',
  headers: { 'user-agent': '...', 'accept-language': 'en-US' },
  tlsFingerprint: 'e7d705a3286e19ea42f587b344ee6865',
});

console.log(result.assessment.score);          // 0–100
console.log(result.assessment.decision.action); // 'allow' | 'challenge' | 'degrade' | 'poison' | 'block' | 'monitor'
```

#### `use(plugin: DetectionPlugin): this`

Registers a custom detection plugin. Plugins run during `evaluate()` alongside built-in detectors.

```typescript
phantomwall.use({
  name: 'custom-geo-check',
  weight: 0.5,
  async analyze(session, request) {
    // Return a ThreatSignal or null
    if (isSuspiciousGeo(request.ip)) {
      return { source: 'geo:suspicious', weight: 0.5, confidence: 0.6, value: {}, timestamp: Date.now() };
    }
    return null;
  },
});
```

#### `receiveProof(sessionId: string, proof: InteractionProof): void`

Ingests a behavioral interaction proof from the client. Proofs are used by the behavioral analyzer on subsequent evaluations.

#### `getSession(sessionId: string): PhantomwallSession | undefined`

Retrieves the current state of a session by ID.

#### `getStats(): { activeSessions: number; totalEvaluations: number }`

Returns aggregate statistics about the engine's current state.

#### `getConfig(): Readonly<PhantomwallConfig>`

Returns the active configuration (read-only).

---

## Types

### PhantomwallConfig

```typescript
interface PhantomwallConfig {
  mode: 'normal' | 'canvas' | 'fragmented' | 'hybrid';
  detection: {
    behavioral: boolean;
    fingerprint: boolean;
    rateAnalysis: boolean;
    tlsFingerprint: boolean;
  };
  protection: {
    domShapeshifting: boolean;
    contentFragments: boolean;
    proofOfInteraction: boolean;
    watermarking: boolean;
    poisoning: boolean;
  };
  thresholds: {
    challengeAt: number;   // default: 40
    degradeAt: number;     // default: 60
    poisonAt: number;      // default: 75
    blockAt: number;       // default: 90
  };
  allowlist: AllowlistEntry[];
  seo: {
    allowVerifiedSearchBots: boolean;
    verifyViaDNS: boolean;
    verifyViaASN: boolean;
    allowedBotPatterns: string[];
  };
  logging: {
    level: 'debug' | 'info' | 'warn' | 'error' | 'silent';
    onThreat?: (assessment: ThreatAssessment) => void;
  };
}
```

### PhantomwallRequest

```typescript
interface PhantomwallRequest {
  ip: string;
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  tlsFingerprint?: string;
  body?: unknown;
}
```

### ThreatAssessment

```typescript
interface ThreatAssessment {
  sessionId: string;
  score: number;              // 0–100
  level: ThreatLevel;         // 'none' | 'low' | 'medium' | 'high' | 'critical'
  category: BotCategory;      // 'search_engine' | 'ai_scraper' | 'headless_browser' | 'curl_like' | 'distributed_bot' | 'unknown' | 'human'
  signals: ThreatSignal[];
  decision: PhantomwallDecision;
  assessedAt: number;
}
```

### ThreatSignal

```typescript
interface ThreatSignal {
  source: string;      // e.g. 'fingerprint:known_ai_bot', 'behavioral:pattern_analysis'
  weight: number;      // 0–1, importance of this signal type
  confidence: number;  // 0–1, certainty of this specific reading
  value: unknown;      // signal-specific data
  timestamp: number;
}
```

### PhantomwallDecision

```typescript
interface PhantomwallDecision {
  action: 'allow' | 'challenge' | 'degrade' | 'poison' | 'block' | 'monitor';
  reason: string;
  confidence: number;
  appliedRules: string[];
}
```

### DetectionPlugin

```typescript
interface DetectionPlugin {
  name: string;
  weight: number;
  analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null>;
}
```

### PhantomwallSession

```typescript
interface PhantomwallSession {
  id: string;
  ip: string;
  userAgent: string;
  startedAt: number;
  lastActivityAt: number;
  requestCount: number;
  score: number;
  signals: ThreatSignal[];
  interactionProofs: InteractionProof[];
  shapeshiftSeed: string;
  watermarkSeed: string;
}
```

---

## Detection Modules

Standalone detection functions used internally by the `Phantomwall` engine. Can also be used directly for custom pipelines.

### `analyzeBehavior(session: PhantomwallSession): ThreatSignal | null`

Analyzes the session's interaction proofs for bot-like patterns: constant scroll velocity, missing mouse jitter, metronomic timing, low focus gap variance.

### `analyzeFingerprint(request: PhantomwallRequest): ThreatSignal | null`

Checks request headers against known AI bot user-agents (GPTBot, ClaudeBot, etc.), headless browser signals, and browser header ordering anomalies.

### `analyzeRate(session: PhantomwallSession): ThreatSignal | null`

Evaluates request rate, path access entropy, sequential page access patterns, and timing regularity. Call `trackRequest(sessionId, path)` on each request to feed data.

### `analyzeTlsFingerprint(request: PhantomwallRequest): ThreatSignal | null`

Matches the TLS fingerprint (JA3/JA4 hash) against known bot frameworks (python-requests, puppeteer, playwright, etc.).

---

## Scoring Functions

### `computeThreatScore(signals: ThreatSignal[]): number`

Aggregates signals into a 0–100 score using weighted averaging with confidence adjustment and signal count multiplier.

### `classifyThreat(score: number): ThreatLevel`

Maps a numeric score to a threat level: none (0–19), low (20–44), medium (45–69), high (70–89), critical (90–100).

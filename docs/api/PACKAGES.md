# Phantomwall — Package API Reference

## @phantomwall/core

The core detection engine. Zero external dependencies.

### `Phantomwall` (class)

The central engine. Create one instance per application.

```typescript
import { Phantomwall } from '@phantomwall/core';

const phantomwall = new Phantomwall({
  mode: 'hybrid',
  detection: { behavioral: true, fingerprint: true, rateAnalysis: true, tlsFingerprint: true },
  protection: { domShapeshifting: true, proofOfInteraction: true, watermarking: true, poisoning: false, contentFragments: false },
  thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
});
```

#### `phantomwall.evaluate(request: PhantomwallRequest): Promise<PhantomwallMiddlewareResult>`

Evaluates a request through all detection plugins and returns a threat assessment with a decision.

#### `phantomwall.use(plugin: DetectionPlugin): this`

Registers a custom detection plugin.

#### `phantomwall.receiveProof(sessionId: string, proof: InteractionProof): void`

Ingests a behavioral interaction proof from the client.

#### `phantomwall.getSession(sessionId: string): PhantomwallSession | undefined`

Retrieves a session by ID.

#### `phantomwall.getStats(): { activeSessions: number; totalEvaluations: number }`

Returns current engine statistics.

### Types

See `packages/core/src/types/index.ts` for the complete type definitions:

- `ThreatLevel` — `'none' | 'low' | 'medium' | 'high' | 'critical'`
- `BotCategory` — `'search_engine' | 'ai_scraper' | 'headless_browser' | 'curl_like' | 'distributed_bot' | 'unknown' | 'human'`
- `PhantomwallAction` — `'allow' | 'challenge' | 'degrade' | 'poison' | 'block' | 'monitor'`
- `ContentMode` — `'normal' | 'canvas' | 'fragmented' | 'hybrid'`
- `PhantomwallConfig` — full configuration interface
- `ThreatAssessment` — result of evaluating a request
- `PhantomwallDecision` — the action to take and why
- `DetectionPlugin` — interface for custom plugins

---

## @phantomwall/server

Framework-agnostic HTTP middleware.

### `createPhantomwallMiddleware(config?: Partial<PhantomwallConfig>)`

Creates the core middleware function. Used by all framework adapters internally.

### Framework Adapters

#### Express / Connect

```typescript
import { createPhantomwallMiddleware } from '@phantomwall/server';
app.use(createPhantomwallMiddleware(config));
```

#### Fastify

```typescript
import { fastifyAdapter } from '@phantomwall/server/fastify';
app.register(fastifyAdapter(config));
```

#### Koa

```typescript
import { koaAdapter } from '@phantomwall/server/koa';
app.use(koaAdapter(config));
```

#### Generic Node.js

```typescript
import { genericAdapter } from '@phantomwall/server/generic';
const handler = genericAdapter(config);
http.createServer((req, res) => handler(req, res, next)).listen(3000);
```

### Internal Modules

- `extractJA4Fingerprint(socket)` — extracts JA4 TLS fingerprint from a TLS socket
- `verifySearchBot(ip, expectedDomain)` — reverse DNS verification for search bots
- `SlidingWindowLimiter` — hard rate limiter (safety net, not detection)

---

## @phantomwall/client

Browser-side script. Ships as IIFE and ESM.

### `PhantomwallClient` (class)

Automatically initializes on page load. Manages telemetry, PoI solving, fragment assembly, and canvas rendering.

```html
<!-- Auto-injected by @phantomwall/server middleware -->
<script src="/__phantomwall/client.js" data-phantomwall-session="abc123"></script>
```

### Internal Modules

- `BehaviorCollector` — collects mouse, scroll, focus, resize, keypress events
- `PoiSolver` — constructs cryptographic proofs from behavioral data
- `FragmentAssembler` — decrypts and assembles content shards (WebCrypto AES-GCM)
- `CanvasRenderer` — renders HTML content to Canvas with click mapping
- `ShapeshifterMapper` — translates shapeshifted class names using session seed

---

## @phantomwall/watermark

Content watermarking engine.

### `WatermarkEngine` (class)

```typescript
import { WatermarkEngine } from '@phantomwall/watermark';

const engine = new WatermarkEngine();
const marked = engine.encode('Your content here', sessionSeed);
const decoded = engine.decode(suspectedContent);
// decoded.sessionId, decoded.timestamp, decoded.confidence
```

### Internal Modules

- `UnicodeStego` — zero-width character encoding/decoding
- `SynonymDictionary` — deterministic synonym selection for bit encoding
- `DnaEncoder` / `DnaDecoder` — three-channel watermark encode/extract

---

## @phantomwall/poison

Adversarial content generation.

### `PoisonEngine` (class)

```typescript
import { PoisonEngine } from '@phantomwall/poison';

const engine = new PoisonEngine({ intensity: 'medium' });
const poisoned = engine.poison('Price: $299.99. Sale ends January 15.');
// "Price: $314.99. Sale ends January 18."
```

### Strategies

- `NumericStrategy` — mutates numbers (prices, quantities, percentages) by ±5–15%
- `TemporalStrategy` — shifts dates by ±1–7 days, preserving format
- `SemanticStrategy` — swaps related-but-wrong terms

---

## @phantomwall/fragments

Cryptographic content sharding.

### `FragmentEngine` (class)

```typescript
import { FragmentEngine } from '@phantomwall/fragments';

const engine = new FragmentEngine();
const manifest = engine.fragment(htmlContent, sessionKey, 5);
// manifest.shards — array of encrypted shards
// manifest.totalShards — number of shards

const isValid = engine.verifyProof(proof, shardIndex, sessionKey, previousHash);
const challenge = engine.generateChallenge(sessionKey, shardIndex);
```

### Internal Modules

- `ContentSplitter` — splits HTML at block-element boundaries
- `encrypt` / `decrypt` — AES-256-GCM with key derivation
- `verifyProofForShard` — validates interaction proofs for shard delivery

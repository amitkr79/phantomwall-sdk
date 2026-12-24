# Phantomwall — Agent Guide

A comprehensive guide for any AI coding agent working on this codebase. Read this once to be productive.

## What Phantomwall Does

Phantomwall protects websites from AI scrapers by ensuring content never exists in a scrapable form. It combines detection (identifying bots), scoring (how confident we are), and response transformation (how we handle them).

The key difference from Cloudflare/DataDome: they're gatekeepers. Pass the check, get raw HTML. Phantomwall transforms the content itself — even if a bot passes detection, it gets canvas pixels, encrypted fragments, or poisoned data.

## Request Flow

```
HTTP Request
    │
    ▼
┌─── @phantomwall/server middleware ───┐
│  1. Extract IP, headers, TLS   │
│  2. Get/create session (cookie) │
│  3. Check allowlist             │
│  4. Verify search bots (DNS)    │
│  5. Check rate limit            │
└────────────┬───────────────────┘
             │
             ▼
┌─── @phantomwall/core evaluation ─────┐
│  6. Run detection plugins:      │
│     - Fingerprint analyzer      │
│     - TLS fingerprint analyzer  │
│     - Rate pattern analyzer     │
│     - Behavioral analyzer       │
│     - Custom plugins            │
│                                 │
│  7. Each returns ThreatSignal:  │
│     { source, weight,           │
│       confidence, value }       │
│                                 │
│  8. Scorer aggregates signals:  │
│     weighted avg * confidence   │
│     * signal count multiplier   │
│     → score 0-100               │
│                                 │
│  9. Decision engine:            │
│     score < 15  → allow         │
│     score < 40  → monitor       │
│     score < 60  → challenge     │
│     score < 75  → degrade       │
│     score < 90  → poison        │
│     score >= 90 → block         │
└────────────┬───────────────────┘
             │
             ▼
┌─── Response Transformation ────┐
│  Based on decision:             │
│                                 │
│  allow/monitor:                 │
│    Normal HTML                  │
│    + DOM shapeshifting          │
│    + watermark injection        │
│    + client script tag          │
│                                 │
│  challenge:                     │
│    PoI challenge page           │
│    Client must prove human      │
│    interaction before content   │
│                                 │
│  degrade:                       │
│    Canvas-rendered content      │
│    OR encrypted fragments       │
│    No queryable DOM             │
│                                 │
│  poison:                        │
│    Plausible but wrong content  │
│    Mutated prices, dates, terms │
│                                 │
│  block:                         │
│    403 Forbidden                │
└────────────┬───────────────────┘
             │
             ▼
┌─── @phantomwall/client (browser) ───┐
│  Runs on every page:            │
│  - BehaviorCollector starts     │
│  - Sends interaction proofs     │
│    to server via beacon/fetch   │
│  - If canvas mode: renders      │
│    content to <canvas>          │
│  - If fragment mode: fetches    │
│    and decrypts shards          │
│  - ShapeshifterMapper maps      │
│    randomized class names       │
└────────────────────────────────┘
```

## Package Details

### @phantomwall/core (`packages/core/`)

The brain. Zero external dependencies.

| File | Purpose |
|------|---------|
| `src/types/index.ts` | All shared types: ThreatSignal, PhantomwallConfig, PhantomwallSession, etc. |
| `src/engine/phantomwall.ts` | Main `Phantomwall` class: session management, evaluation orchestration |
| `src/detection/behavioral.ts` | Scroll physics, mouse jitter, timing entropy analysis |
| `src/detection/fingerprint.ts` | HTTP header analysis, known bot UA matching |
| `src/detection/rate-analysis.ts` | Request rate, path entropy, timing regularity |
| `src/detection/tls-fingerprint.ts` | JA3/JA4 TLS ClientHello fingerprint matching |
| `src/scoring/scorer.ts` | Weighted signal aggregation → score → decision |
| `src/utils/crypto.ts` | Hash, HMAC, session ID generation |

### @phantomwall/client (`packages/client/`)

Browser script. Must stay under 12KB minified.

| File | Purpose |
|------|---------|
| `src/index.ts` | `PhantomwallClient` orchestrator, auto-init on DOMContentLoaded |
| `src/telemetry/collector.ts` | `BehaviorCollector`: mouse, scroll, focus, resize, keypress |
| `src/poi/solver.ts` | `PoiSolver`: constructs cryptographic interaction proofs |
| `src/fragments/assembler.ts` | `FragmentAssembler`: decrypts AES-GCM shards in sequence |
| `src/canvas/renderer.ts` | `CanvasRenderer`: HTML → canvas pixels with click mapping |
| `src/shapeshifter/mapper.ts` | `ShapeshifterMapper`: session-seed class name translation |

### @phantomwall/server (`packages/server/`)

HTTP middleware. Framework-agnostic core with thin adapters.

| File | Purpose |
|------|---------|
| `src/middleware/phantomwall-middleware.ts` | Core middleware: cookies, evaluation, transformation |
| `src/adapters/express.ts` | Express/Connect adapter |
| `src/adapters/fastify.ts` | Fastify plugin adapter |
| `src/adapters/koa.ts` | Koa middleware adapter |
| `src/adapters/generic.ts` | Raw Node http adapter |
| `src/fingerprint/ja4.ts` | TLS fingerprint extraction from socket |
| `src/fingerprint/dns-verify.ts` | Reverse DNS bot verification with cache |
| `src/ratelimit/sliding-window.ts` | Hard rate limit enforcer |

### @phantomwall/watermark (`packages/watermark/`)

Invisible content fingerprinting.

| File | Purpose |
|------|---------|
| `src/index.ts` | `WatermarkEngine` class: encode and decode |
| `src/dna/encoder.ts` | 3-layer watermark embedding |
| `src/dna/decoder.ts` | Watermark extraction and session ID recovery |
| `src/unicode/steganography.ts` | Zero-width character encoding/decoding |
| `src/synonym/dictionary.ts` | Synonym pairs for bit-encoding via word choice |

### @phantomwall/poison (`packages/poison/`)

Adversarial content generation.

| File | Purpose |
|------|---------|
| `src/index.ts` | `PoisonEngine` class |
| `src/generator/poison-engine.ts` | Orchestrates all mutation strategies |
| `src/strategy/numeric.ts` | Price/quantity mutation (+-5-15%) |
| `src/strategy/temporal.ts` | Date shifting (+-1-7 days) |
| `src/strategy/semantic.ts` | Term swaps (CEO→CFO, quarterly→annual) |

### @phantomwall/fragments (`packages/fragments/`)

Encrypted content sharding.

| File | Purpose |
|------|---------|
| `src/index.ts` | `FragmentEngine` class |
| `src/encrypt/aes-gcm.ts` | AES-256-GCM with key derivation |
| `src/shard/splitter.ts` | HTML splitting at block boundaries |
| `src/assembly/protocol.ts` | Shard delivery + interaction proof verification |

## How to Add Things

### New Detection Plugin

```typescript
// packages/core/src/detection/my-detector.ts
import type { DetectionPlugin, PhantomwallSession, PhantomwallRequest, ThreatSignal } from '../types';

export const myDetector: DetectionPlugin = {
  name: 'my-detector',
  weight: 0.5,  // how much this detector matters (0-1)

  async analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null> {
    // Your detection logic here
    // Return null if no threat detected

    return {
      source: 'my-detector:reason',
      weight: 0.6,       // signal strength
      confidence: 0.8,   // how sure you are
      value: { /* any diagnostic data */ },
      timestamp: Date.now(),
    };
  },
};
```

Then register: `phantomwall.use(myDetector)`

### New Framework Adapter

1. Copy `packages/server/src/adapters/express.ts`
2. Map the framework's request to `PhantomwallRequest`: `{ ip, method, url, headers }`
3. Hook into the response to: set headers, inject client script, transform HTML
4. Export from `packages/server/src/index.ts`

### New Poisoning Strategy

```typescript
// packages/poison/src/strategy/my-strategy.ts
export function applyMyStrategy(text: string, seed: string): string {
  // Find patterns in text, mutate them plausibly
  return mutatedText;
}
```

Register in `packages/poison/src/generator/poison-engine.ts`.

### New Watermark Layer

Add encoding in `packages/watermark/src/dna/encoder.ts` and matching decoding in `decoder.ts`. The 3 existing layers (unicode, synonym, whitespace) are applied in sequence — add yours to the chain.

## Testing

```bash
pnpm test                           # All tests
pnpm test --filter=@phantomwall/core      # Single package
pnpm test:unit                      # Unit tests only
pnpm test:integration               # Integration tests only
```

Write tests alongside source: `my-module.ts` → `my-module.test.ts`

## Common Pitfalls

1. **Watermark backward compat**: The unicode steganography format is a wire format. If you change how bits are encoded, existing watermarks become unreadable. Add new layers instead of modifying existing ones.

2. **Fragment proof chain**: The key derivation for shard N depends on the proof for shard N-1. Changing the derivation formula breaks all in-flight sessions.

3. **Client bundle size**: Every import matters. The 12KB budget is tight. Use tree-shaking-friendly exports. No large dependencies.

4. **Scoring weights**: Small changes cascade across all decisions. A weight change from 0.6 to 0.7 on fingerprint detection changes the score for every request. Test extensively.

5. **Session key material**: Session seeds (shapeshiftSeed, watermarkSeed) are generated once per session. Don't regenerate mid-session — it breaks the client-server mapping.

## Innovation Map

| Feature | Category | Rationale |
|---------|----------|-----------|
| TLS fingerprinting | Industry-standard (our impl) | Proven technique, essential baseline |
| UA bot detection | Industry-standard (our impl) | Low-cost high-value first filter |
| Rate limiting | Industry-standard (our impl) | Necessary but insufficient alone |
| DNS bot verification | Industry-standard (our impl) | Google-recommended for Googlebot |
| Proof-of-Interaction | **Our innovation** | CAPTCHAs are solved by AI; continuous behavioral proof is not |
| Content watermarking | **Our innovation** | No SDK-level watermarking exists; enables forensic tracing |
| Adversarial poisoning | **Our innovation** | Blocking alerts scrapers; poisoning makes data unreliable |
| Cryptographic fragments | **Our innovation** | Economic barrier — can't parallelize scraping |
| DOM shapeshifting | **Our innovation** | Selector-based scraping breaks every session |
| Canvas rendering | **Our innovation** | Content as pixels, not DOM — eliminates entire attack class |
| Economic deterrent model | **Our innovation** | Combined cost: $0.0001/page → ~$0.50/page at scale |

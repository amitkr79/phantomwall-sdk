<p align="center">
  <img src="./assets/logo.png" alt="Phantomwall logo" width="84" />
  <h1 align="center">Phantomwall</h1>
  <p align="center">
    <strong>Shield your web content from AI scrapers, frontier model crawlers, and automation bots.</strong>
  </p>
  <p align="center">
    <a href="#quick-start">Quick Start</a> · <a href="#features">Features</a> · <a href="#packages">Packages</a> · <a href="#how-it-works">How It Works</a> · <a href="#configuration">Configuration</a>
  </p>
</p>

---

## Why Phantomwall

AI crawlers — GPTBot, ClaudeBot, CCBot, ByteSpider, and dozens more — are scraping the web at industrial scale to train frontier models. Headless browsers powered by Puppeteer, Playwright, and Selenium extract structured data from any page in seconds. The content you create, the prices you set, the data your users trust you with — all of it is being harvested.

**Existing solutions are gatekeepers.** Cloudflare Bot Management, DataDome, Akamai Bot Manager, and PerimeterX all follow the same model: challenge the visitor at the door, and if they pass, serve the real content as plain HTML. Once a bot gets past the gate — and sophisticated bots do — they get everything.

**Phantomwall takes a fundamentally different approach.** Content never exists in a scrapable form. Instead of deciding *who gets in*, Phantomwall controls *what they get* — rendering content to canvas, splitting it into encrypted fragments, shapeshifting the DOM on every page load, and poisoning data served to detected bots. Even if a scraper bypasses every detection layer, the content it receives is either unreadable, encrypted, or subtly wrong.

The result: scraping a single page goes from ~$0.0001 to ~$0.50. At scale, that breaks the economics of automated data extraction entirely.

---

## Features

### Industry-Standard Detection (Our Implementation)

These are well-established bot detection techniques. Phantomwall implements them with a clean, composable architecture and no third-party dependencies.

| Technique | Description |
|-----------|-------------|
| **TLS Fingerprinting (JA3/JA4)** | Every TLS client produces a unique handshake signature. Puppeteer, Playwright, `python-requests`, and Go's `net/http` each have known fingerprints that can't be spoofed without modifying the TLS library itself. |
| **HTTP Header Analysis** | Real browsers send headers in a consistent, browser-specific order with specific values. Bots frequently miss headers like `sec-fetch-mode`, send `connection: close`, or have anomalous header ordering. |
| **Known Bot Identification** | Maintains a database of AI crawler user-agent patterns — GPTBot, ClaudeBot, Anthropic-AI, Google-Extended, PerplexityBot, ByteSpider, CCBot, DiffBot, and more. |
| **Rate & Pattern Analysis** | Goes beyond simple rate limiting. Analyzes path entropy (humans browse chaotically, scrapers follow patterns), timing regularity (bots are metronomic), and sequential access patterns (pagination scraping). |
| **Reverse DNS Verification** | When a request claims to be Googlebot or Bingbot, Phantomwall performs reverse DNS lookup followed by forward DNS to cryptographically verify the claim. Results are cached to avoid latency. |
| **Session Tracking** | Per-visitor session management with threat score accumulation over time. A single suspicious signal won't trigger action, but a pattern of signals will. |

### Our Innovations (Unique to Phantomwall)

These techniques do not exist in any commercial bot protection product. They represent a paradigm shift from *gatekeeping* to *content protection*.

#### Proof-of-Interaction (PoI)

Traditional CAPTCHAs are a one-time gate — and modern AI solves them reliably. Phantomwall replaces CAPTCHAs with **continuous behavioral proof** that runs throughout the entire session, not just at entry.

The system analyzes:
- **Scroll physics** — humans decelerate before stopping; bots maintain constant velocity
- **Mouse jitter** — human cursor movement has natural micro-deviations; bots move in smooth lines or predefined curves
- **Timing entropy** — the intervals between human actions have high Shannon entropy; bot actions are metronomically regular
- **Focus patterns** — humans switch focus with natural, variable timing; bots have unnaturally consistent or zero gaps

If the behavioral score drops mid-session, content delivery degrades in real time. There is no single checkpoint to bypass.

#### Content DNA Watermarking

Every piece of content served by Phantomwall carries an invisible, session-specific watermark encoded through three independent channels:

1. **Zero-width Unicode steganography** — binary data encoded as sequences of zero-width characters (ZWJ, ZWNJ, ZWS, ZWSP) inserted between words
2. **Synonym substitution** — deterministic word choice from synonym tables, where the specific synonym selected encodes bits of data
3. **Whitespace variation** — standard spaces selectively replaced with thin spaces, hair spaces, or other Unicode whitespace characters

If your content appears in an AI training dataset, a competitor's page, or a scraping dump, Phantomwall can extract the watermark and identify the exact session, timestamp, and IP address that leaked it.

#### Adversarial Content Poisoning

When Phantomwall detects a likely bot — even with low confidence — it doesn't block the request. Instead, it serves **plausible but subtly wrong content**:

- **Numeric mutation** — prices shifted ±5–15% with realistic rounding ($299.99 → $314.99)
- **Temporal shifting** — dates moved ±1–7 days while preserving format
- **Semantic substitution** — related-but-wrong terms swapped ("CEO" → "CFO", "quarterly" → "annual")

This is far more damaging to scrapers than a 403 error. A blocked request tells the operator to try harder. Poisoned data enters their pipeline as "good" data, corrupting downstream analysis, model training, and competitive intelligence. The scraper can never be sure which data points are real.

#### Cryptographic Content Fragments

Content is split into N encrypted shards at the server. Each shard is encrypted with AES-256-GCM, and **each shard's decryption key is derived from proof that the client interacted with the previous shard**.

```
Shard 1: encrypted(chunk_1, key = HKDF(session_key, 0, "genesis"))
Shard 2: encrypted(chunk_2, key = HKDF(session_key, 1, proof_hash_1))
Shard 3: encrypted(chunk_3, key = HKDF(session_key, 2, proof_hash_2))
```

This means:
- Shards can't be decrypted in parallel — they must be consumed sequentially
- Each shard requires a valid interaction proof — no bulk downloading
- The page source contains only ciphertext — not even partial content is readable

#### DOM Shapeshifting

Every page load generates a unique DOM structure using a session-specific seed:

- **CSS class names** are randomized (`product-price` → `x7f2k9a`)
- **DOM nesting depth** changes (wrapper divs added/removed)
- **Attribute names** are transformed
- **Element order** is shuffled (visual layout preserved via CSS grid/flex `order`)

Scrapers that rely on CSS selectors, XPath, or DOM structure break on every single page load. The only way to extract data is visual parsing — which is caught by the behavioral analysis layer.

#### Canvas DOM Rendering

The nuclear option: render all content to an HTML5 Canvas element. The DOM contains a single `<canvas>` tag — no text nodes, no elements, no attributes to query. Content exists only as pixels.

Phantomwall supports a **hybrid mode** for SEO: verified search engine bots (confirmed via reverse DNS and ASN) receive clean, semantic HTML. All other visitors receive canvas-rendered content. This is not cloaking — it's the same content in a different rendering format, which Google's own guidelines permit.

#### Economic Deterrent Model

Each technique alone is bypassable with enough effort. Combined, they create an **economic wall**:

| Step a scraper must take | Cost |
|--------------------------|------|
| Simulate human behavior continuously | Expensive (real browser + GPU) |
| Solve interaction proofs in sequence | Slow (can't parallelize) |
| Reassemble encrypted fragments | Sequential (key chaining) |
| Parse shapeshifted DOM | New selectors every session |
| Distinguish real from poisoned content | Impossible without ground truth |

**Estimated cost per page: ~$0.50+ vs ~$0.0001 for unprotected sites.** At the scale AI training requires (millions of pages), this makes scraping economically nonviable.

---

## Quick Start

```bash
# Install
pnpm add @phantomwall/core @phantomwall/server @phantomwall/client

# Or install the full suite
pnpm add @phantomwall/core @phantomwall/server @phantomwall/client @phantomwall/watermark @phantomwall/poison @phantomwall/fragments
```

```typescript
import express from 'express';
import { createPhantomwallMiddleware } from '@phantomwall/server';

const app = express();

app.use(createPhantomwallMiddleware({
  mode: 'hybrid',
  logging: {
    level: 'info',
    onThreat: (assessment) => {
      console.log(`[Phantomwall] ${assessment.sessionId}: score=${assessment.score} action=${assessment.decision.action}`);
    },
  },
}));

app.get('/', (req, res) => {
  res.send('<html><body><h1>Protected by Phantomwall</h1></body></html>');
});

app.listen(3000);
```

That's it. Phantomwall handles detection, scoring, session management, client script injection, and content transformation automatically.

---

## Packages

### TypeScript / Node.js

| Package | Description | Size |
|---------|-------------|------|
| [`@phantomwall/core`](./packages/core) | Detection engine, threat scoring, decision logic, session management | ~15 KB |
| [`@phantomwall/client`](./packages/client) | Browser script: behavioral telemetry, PoI solver, fragment assembler, canvas renderer | ~8 KB |
| [`@phantomwall/server`](./packages/server) | Framework-agnostic HTTP middleware with adapters for Express, Fastify, Koa, and raw Node.js | ~12 KB |
| [`@phantomwall/watermark`](./packages/watermark) | Content DNA watermarking: zero-width unicode, synonym substitution, whitespace encoding | ~6 KB |
| [`@phantomwall/poison`](./packages/poison) | Adversarial content generation: numeric, temporal, and semantic mutation strategies | ~5 KB |
| [`@phantomwall/fragments`](./packages/fragments) | Cryptographic content sharding: AES-256-GCM encryption with chained interaction proofs | ~4 KB |
| [`@phantomwall/core-edge`](./packages/core-edge) | Zero-Node-dependency edge runtime engine for Cloudflare Workers, Vercel Edge, CloudFront, and Deno Deploy | ~10 KB |
| [`@phantomwall/otel`](./packages/otel) | Zero-dependency OpenTelemetry tracing and metrics integration | ~3 KB |
| [`@phantomwall/admin`](./packages/admin) | Admin REST API, analytics engine, GDPR controls, and signed webhook dispatcher | ~8 KB |

### Multi-Language SDKs

| SDK | Location | Description |
|-----|----------|-------------|
| **Go** | [`sdks/go`](./sdks/go) | `net/http` middleware with detection engine, fingerprinting, and threat scoring |
| **Python** | [`sdks/python`](./sdks/python) | Django middleware, Flask extension, and FastAPI middleware |
| **Ruby** | [`sdks/ruby`](./sdks/ruby) | Rack middleware for Rails and Sinatra |

**Minimum install:** `@phantomwall/core` + `@phantomwall/server` + `@phantomwall/client` gives you detection, scoring, behavioral analysis, and DOM shapeshifting.

**Full install:** Add `@phantomwall/watermark`, `@phantomwall/poison`, and `@phantomwall/fragments` for content watermarking, adversarial poisoning, and encrypted content sharding.

---

## Content Delivery Modes

| Mode | How it works | SEO | Best for |
|------|-------------|-----|----------|
| `normal` | Standard HTML with DOM shapeshifting and watermarking | Full SEO | Sites needing maximum compatibility |
| `canvas` | All content rendered to HTML5 Canvas — no readable DOM | No SEO | SaaS dashboards, banking, internal tools |
| `fragmented` | Content split into encrypted shards, assembled client-side | No SEO | Premium content, paid articles, sensitive data |
| `hybrid` | Verified search bots get clean HTML; everyone else gets canvas/fragments | Full SEO | E-commerce, news, any SEO-dependent site |

```typescript
createPhantomwallMiddleware({
  mode: 'hybrid', // Recommended for most sites
});
```

---

## Configuration

```typescript
interface PhantomwallConfig {
  // Content delivery mode
  mode: 'normal' | 'canvas' | 'fragmented' | 'hybrid';

  // Detection layers — toggle independently
  detection: {
    behavioral: boolean;       // Mouse, scroll, timing analysis
    fingerprint: boolean;      // HTTP header & user-agent analysis
    rateAnalysis: boolean;     // Request pattern entropy analysis
    tlsFingerprint: boolean;   // JA3/JA4 TLS handshake analysis
  };

  // Protection mechanisms — toggle independently
  protection: {
    domShapeshifting: boolean;    // Randomize DOM structure per session
    contentFragments: boolean;    // Encrypt and shard content
    proofOfInteraction: boolean;  // Require continuous behavioral proof
    watermarking: boolean;        // Embed invisible content watermarks
    poisoning: boolean;           // Serve wrong data to detected bots
  };

  // Score thresholds (0–100) — tune per your risk tolerance
  thresholds: {
    challengeAt: number;   // Default: 40 — require proof-of-interaction
    degradeAt: number;     // Default: 60 — switch to canvas/fragments
    poisonAt: number;      // Default: 75 — serve adversarial content
    blockAt: number;       // Default: 90 — hard block (last resort)
  };

  // Allowlisted visitors — bypass all checks
  allowlist: Array<{
    type: 'ip' | 'cidr' | 'user-agent' | 'asn';
    value: string;
    reason: string;
  }>;

  // SEO configuration
  seo: {
    allowVerifiedSearchBots: boolean;  // Serve clean HTML to Googlebot etc.
    verifyViaDNS: boolean;             // Reverse DNS verification
    verifyViaASN: boolean;             // ASN verification
    allowedBotPatterns: string[];      // e.g. ['googlebot', 'bingbot']
  };

  // Logging and monitoring
  logging: {
    level: 'debug' | 'info' | 'warn' | 'error' | 'silent';
    onThreat?: (assessment: ThreatAssessment) => void;
  };
}
```

All configuration is optional. Sensible defaults are applied for every field.

---

## Framework Support

### Express / Connect

```typescript
import { createPhantomwallMiddleware } from '@phantomwall/server';
app.use(createPhantomwallMiddleware({ mode: 'hybrid' }));
```

### Fastify

```typescript
import { fastifyAdapter } from '@phantomwall/server/fastify';
app.register(fastifyAdapter({ mode: 'hybrid' }));
```

### Koa

```typescript
import { koaAdapter } from '@phantomwall/server/koa';
app.use(koaAdapter({ mode: 'hybrid' }));
```

### Generic Node.js (http / https)

```typescript
import { genericAdapter } from '@phantomwall/server/generic';
const handler = genericAdapter({ mode: 'hybrid' });

http.createServer((req, res) => {
  handler(req, res, () => {
    res.end('<html><body>Protected</body></html>');
  });
}).listen(3000);
```

### Planned

- **Python** — Django middleware, Flask extension, FastAPI middleware
- **Go** — `net/http` middleware, Gin, Echo, Fiber adapters
- **Ruby** — Rack middleware for Rails, Sinatra

---

## How It Works

```
 Request arrives
       │
       ▼
 ┌─────────────────────┐
 │  TLS Fingerprint     │──→ Known bot framework? (JA4 hash match)
 │  extraction          │
 └─────────┬───────────┘
           │
 ┌─────────▼───────────┐
 │  Allowlist &         │──→ Verified search bot? (reverse DNS + ASN)
 │  SEO bot check       │    → Serve clean HTML for indexing
 └─────────┬───────────┘
           │
 ┌─────────▼───────────┐
 │  Detection pipeline  │
 │  • HTTP fingerprint  │
 │  • Rate analysis     │──→ Each plugin produces a ThreatSignal
 │  • Behavioral score  │    with weight (importance) and
 │  • TLS analysis      │    confidence (certainty)
 │  • Custom plugins    │
 └─────────┬───────────┘
           │
 ┌─────────▼───────────┐
 │  Threat Scorer       │──→ Weighted aggregation of all signals
 │  score: 0–100        │    Signal count multiplier for compounding
 └─────────┬───────────┘
           │
 ┌─────────▼───────────┐
 │  Decision Engine     │
 │  • allow     (0-14)  │
 │  • monitor  (15-39)  │
 │  • challenge(40-59)  │──→ Determines response action
 │  • degrade  (60-74)  │
 │  • poison   (75-89)  │
 │  • block    (90-100) │
 └─────────┬───────────┘
           │
 ┌─────────▼───────────┐
 │  Response Transform  │
 │  • Inject client.js  │
 │  • Shapeshift DOM    │──→ Content served in the appropriate
 │  • Watermark content │    protected form
 │  • Fragment/encrypt  │
 │  • Poison content    │
 │  • Render to canvas  │
 └──────────────────────┘
```

---

## Comparison vs Existing Solutions

| Capability | Phantomwall | Cloudflare Bot Mgmt | DataDome | PerimeterX |
|------------|-------|---------------------|----------|------------|
| TLS fingerprinting | Yes | Yes | Yes | Yes |
| Behavioral analysis | Continuous | At gate | At gate | At gate |
| Rate limiting | Pattern-based | Yes | Yes | Yes |
| Bot database | Yes | Yes (larger) | Yes (larger) | Yes (larger) |
| **Canvas rendering** | Yes | No | No | No |
| **Content fragmentation** | Yes | No | No | No |
| **DOM shapeshifting** | Yes | No | No | No |
| **Content watermarking** | Yes | No | No | No |
| **Adversarial poisoning** | Yes | No | No | No |
| **Proof-of-Interaction** | Yes | No | No | No |
| Self-hosted | Yes | No (SaaS) | No (SaaS) | No (SaaS) |
| Open source | Yes | No | No | No |
| Framework agnostic | Yes | Proxy-based | Proxy-based | Proxy-based |
| No third-party data | Yes | No | No | No |

**Where they're stronger:** Cloudflare, DataDome, and PerimeterX have massive bot signature databases built over years of traffic data. Phantomwall compensates by making detection less critical — even undetected bots get unusable content.

**Where Phantomwall is stronger:** Every innovation listed above. No vendor lock-in. No data leaving your infrastructure. And a fundamentally different security model: protect the content, not just the door.

---

## Business Domains

| Business | Recommended Mode | Why |
|----------|-----------------|-----|
| **SaaS Dashboards** (Notion, Figma-style) | `canvas` | No SEO needed; full canvas protection for user data |
| **Banking & Financial Portals** | `canvas` | Sensitive data must never exist as DOM; compliance-friendly |
| **E-commerce** | `hybrid` | Product pages need SEO; canvas for authenticated/pricing pages |
| **News & Media** | `hybrid` + poisoning | SEO for articles; poison scraped content to protect IP |
| **Healthcare Portals** | `canvas` | Patient data protection; no SEO requirement |
| **Internal Tools & Admin Panels** | `canvas` | Zero external access needed; maximum protection |
| **Paid Content / Courses** | `fragmented` | Preview pages get SEO; paid content is fragmented + encrypted |
| **Government & Legal** | `hybrid` | Public info stays accessible; sensitive documents get canvas |
| **Real Estate / Travel** | `hybrid` + poisoning | Listings need SEO; poison pricing data to prevent undercutting |

---

## Project Structure

```
phantomwall-sdk/
├── packages/
│   ├── core/              # Detection engine, scoring, types
│   │   └── src/
│   │       ├── detection/   # Behavioral, fingerprint, rate, TLS analyzers
│   │       ├── scoring/     # Threat scorer and decision engine
│   │       ├── engine/      # Main Phantomwall class
│   │       ├── types/       # TypeScript type definitions
│   │       └── utils/       # Crypto utilities
│   ├── client/            # Browser-side script
│   │   └── src/
│   │       ├── telemetry/   # Behavioral data collector
│   │       ├── poi/         # Proof-of-Interaction solver
│   │       ├── fragments/   # Client-side fragment assembler
│   │       ├── canvas/      # Canvas content renderer
│   │       └── shapeshifter/ # DOM class name mapper
│   ├── server/            # HTTP middleware
│   │   └── src/
│   │       ├── middleware/   # Core middleware factory
│   │       ├── fingerprint/  # JA4, DNS verification
│   │       ├── ratelimit/    # Sliding window rate limiter
│   │       └── adapters/     # Express, Fastify, Koa, generic
│   ├── watermark/         # Content DNA watermarking
│   │   └── src/
│   │       ├── dna/         # Encoder and decoder
│   │       ├── unicode/     # Zero-width steganography
│   │       └── synonym/     # Synonym dictionary
│   ├── poison/            # Adversarial content generation
│   │   └── src/
│   │       ├── generator/   # Poison engine
│   │       └── strategy/    # Numeric, temporal, semantic
│   └── fragments/         # Cryptographic content sharding
│       └── src/
│           ├── encrypt/     # AES-256-GCM
│           ├── shard/       # Content splitter
│           └── assembly/    # Delivery protocol
├── examples/              # Working examples per framework
├── docs/
│   └── architecture/      # System design, threat model
├── configs/               # Shared build/test configuration
└── .github/workflows/     # CI and release pipelines
```

---

## For AI Agents Working on This Codebase

If you are an AI agent (Claude, Copilot, Cursor, etc.) working on this project, here is what you need to know:

- **Monorepo** managed with pnpm workspaces and Turborepo
- **Build:** `pnpm build` (all packages) or `pnpm build:core` / `pnpm build:client` / `pnpm build:server`
- **Test:** `pnpm test` (all) or `pnpm test:unit` / `pnpm test:integration`
- **Package dependencies:** `core` has no internal deps. `client` and `server` depend on `core`. `watermark`, `poison`, and `fragments` are standalone.
- **Adding a detection plugin:** Implement the `DetectionPlugin` interface from `@phantomwall/core` and register it with `phantomwall.use(plugin)`.
- **Adding a framework adapter:** Create a thin wrapper in `packages/server/src/adapters/` that maps framework-specific request/response objects to the generic middleware signature.
- **Key files:**
  - `packages/core/src/engine/phantomwall.ts` — the main Phantomwall class, start here
  - `packages/core/src/types/index.ts` — all TypeScript interfaces
  - `packages/core/src/scoring/scorer.ts` — threat scoring algorithm
  - `packages/server/src/middleware/phantomwall-middleware.ts` — HTTP middleware factory

---

## Contributing

Contributions are welcome. Here's how to get started:

1. **Fork and clone** the repository
2. **Install dependencies:** `pnpm install`
3. **Build all packages:** `pnpm build`
4. **Run tests:** `pnpm test`
5. **Create a branch** for your changes
6. **Submit a pull request** with a clear description

### Development Guidelines

- All code is TypeScript with strict mode enabled
- Each package has its own build, test, and lint scripts
- Changes to `@phantomwall/core` types should maintain backwards compatibility
- Detection plugins should be stateless where possible
- Client bundle size must stay under 12 KB (enforced by CI)
- Use [changesets](https://github.com/changesets/changesets) for version management

### Areas Where Help Is Needed

- Python, Go, and Ruby server adapters
- Additional TLS fingerprint databases
- Performance benchmarking and optimization
- Documentation and examples
- Real-world testing and false-positive tuning

---

## License

MIT License. See [LICENSE](./LICENSE) for details.

---

<p align="center">
  <strong>Phantomwall</strong> — because your content is yours.
</p>

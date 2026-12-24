# AGENTS.md — Phantomwall

Instructions for any AI coding agent working on this repository.

## Project Overview

Phantomwall is a framework-agnostic anti-AI-scraping SDK that protects websites from frontier model crawlers, headless browsers, and automation bots. It is a TypeScript monorepo with 6 packages.

The core insight: existing bot protection (Cloudflare, DataDome, Akamai, PerimeterX) are gatekeepers — they check at the door and serve raw HTML once you pass. Phantomwall ensures content never exists in a scrapable form, through layered content transformation and continuous behavioral verification.

## Directory Structure

```
phantomwall-sdk/
├── packages/
│   ├── core/           Detection engine, threat scoring, decision logic
│   │   └── src/
│   │       ├── detection/    Behavioral, fingerprint, rate, TLS analyzers
│   │       ├── scoring/      Weighted signal aggregation
│   │       ├── engine/       Main Phantomwall class
│   │       ├── types/        All shared TypeScript types
│   │       └── utils/        Crypto helpers
│   ├── client/         Browser-side script (~8KB target)
│   │   └── src/
│   │       ├── telemetry/    Mouse, scroll, focus, resize collection
│   │       ├── poi/          Proof-of-Interaction solver
│   │       ├── fragments/    Encrypted shard assembler
│   │       ├── canvas/       DOM-to-canvas renderer
│   │       └── shapeshifter/ Session-specific class name mapper
│   ├── server/         Framework-agnostic HTTP middleware
│   │   └── src/
│   │       ├── middleware/   Core middleware factory
│   │       ├── adapters/     Express, Fastify, Koa, generic Node
│   │       ├── fingerprint/  JA4 TLS + DNS bot verification
│   │       └── ratelimit/    Sliding window limiter
│   ├── watermark/      Content DNA watermarking
│   │   └── src/
│   │       ├── dna/          Encoder + decoder
│   │       ├── unicode/      Zero-width character steganography
│   │       └── synonym/      Synonym substitution dictionary
│   ├── poison/         Adversarial content generation
│   │   └── src/
│   │       ├── generator/    PoisonEngine orchestrator
│   │       └── strategy/     Numeric, temporal, semantic mutators
│   └── fragments/      Cryptographic content sharding
│       └── src/
│           ├── encrypt/      AES-256-GCM encrypt/decrypt
│           ├── shard/        Content splitter
│           └── assembly/     Shard delivery protocol
├── examples/           Express, Fastify, Koa usage examples
├── docs/
│   ├── architecture/   System design, threat model
│   └── api/            Per-package API references
├── configs/            Shared vitest config
└── .github/workflows/  CI + release pipelines
```

## Package Dependency Graph

```
@phantomwall/core  (zero external deps)
    ↑
    ├── @phantomwall/client   (depends on core types)
    └── @phantomwall/server   (depends on core)
            ↑
            ├── @phantomwall/watermark  (standalone, used by server)
            ├── @phantomwall/poison     (standalone, used by server)
            └── @phantomwall/fragments  (standalone, used by server)
```

## Commands

```bash
pnpm install          # Install all dependencies
pnpm build            # Build all packages (respects dependency order)
pnpm test             # Run all test suites
pnpm typecheck        # TypeScript strict check across all packages
pnpm lint             # Prettier formatting check
pnpm dev              # Watch mode for development
pnpm changeset        # Create a changeset for versioning
```

## Architecture Decisions

1. **Plugin-based detection**: New detectors implement `DetectionPlugin` interface and register via `phantomwall.use(plugin)`. This keeps core stable while allowing extension.

2. **Weighted signal scoring**: Each detector produces a `ThreatSignal` with `weight` (0-1, importance) and `confidence` (0-1, certainty). The scorer aggregates these, with a signal count multiplier — more signals = higher confidence in the final score.

3. **Configurable thresholds**: The decision engine uses configurable score thresholds, not hardcoded rules. Default: challenge at 40, degrade at 60, poison at 75, block at 90.

4. **Framework-agnostic middleware**: The core middleware is a plain function. Framework adapters (Express, Fastify, Koa) are thin wrappers that map framework-specific request/response objects.

5. **Client budget**: The browser script must stay under 12KB minified. CI enforces this. Every byte matters for user experience.

## What's Industry-Standard vs Our Innovation

**Industry-standard (our implementation):**
- TLS/HTTP fingerprinting (JA3/JA4)
- User-agent bot detection
- Rate limiting and pattern analysis
- Reverse DNS search bot verification
- Session tracking

**Our innovations (unique to Phantomwall):**
- Proof-of-Interaction: continuous behavioral verification, not one-time CAPTCHAs
- Content DNA Watermarking: 3-layer invisible watermarks to trace leaked content
- Adversarial Poisoning: serve wrong data to bots instead of blocking them
- Cryptographic Fragments: chained encrypted shards requiring sequential interaction proofs
- DOM Shapeshifting: per-session CSS class and DOM structure randomization
- Canvas Rendering: content as pixels, not queryable DOM nodes
- Economic Deterrent Model: combined techniques raise scraping cost from $0.0001 to ~$0.50/page

## Testing

Each package has its own test suite run via vitest. Tests live alongside source files or in `__tests__/` directories.

- Unit tests: each detection plugin, scoring logic, encryption, watermarking
- Integration tests: full request flow through server middleware

## Common Tasks

### Adding a new detection plugin

1. Create a file in `packages/core/src/detection/`
2. Implement the `DetectionPlugin` interface:
   ```typescript
   interface DetectionPlugin {
     name: string;
     weight: number;
     analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null>;
   }
   ```
3. Return `null` if no threat signal, or a `ThreatSignal` with source, weight, confidence, value
4. Register: `phantomwall.use(yourPlugin)`

### Adding a framework adapter

1. Copy `packages/server/src/adapters/express.ts`
2. Map the framework's request object to `PhantomwallRequest`
3. Map the framework's response hooks to inject headers and transform content
4. Export from `packages/server/src/index.ts`

### Adding a poisoning strategy

1. Create a file in `packages/poison/src/strategy/`
2. Export a function that takes text and returns mutated text
3. Register it in `packages/poison/src/generator/poison-engine.ts`

### Modifying scoring

The scoring algorithm is in `packages/core/src/scoring/scorer.ts`. Changes here affect all threat assessments globally. Test thoroughly. Do not change default weights without discussion.

## Protected Internals — Do Not Modify Without Discussion

- `packages/core/src/scoring/scorer.ts` — scoring weights and aggregation formula
- Default thresholds in `packages/core/src/engine/phantomwall.ts` (40/60/75/90)
- `packages/fragments/src/assembly/protocol.ts` — proof chain protocol
- `packages/watermark/src/unicode/steganography.ts` — encoding format (backward compat)
- `packages/fragments/src/encrypt/aes-gcm.ts` — key derivation chain

## Code Style

- TypeScript strict, no `any`
- No comments unless WHY is non-obvious
- Composition over inheritance
- Type-only imports where possible
- No emojis in code

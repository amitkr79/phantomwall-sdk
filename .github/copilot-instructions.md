# GitHub Copilot Instructions — Phantomwall

## What This Project Is

Phantomwall is a framework-agnostic, anti-AI-scraping SDK. It protects web content from frontier model crawlers (GPTBot, ClaudeBot), headless browsers (Puppeteer, Playwright), and automation bots. Unlike Cloudflare or DataDome which act as gatekeepers, Phantomwall transforms how content is delivered so it never exists in a scrapable form.

## Monorepo Structure

```
phantomwall-sdk/
├── packages/
│   ├── core/           @phantomwall/core        — Detection engine, scoring, decisions
│   ├── client/         @phantomwall/client       — Browser script (telemetry, PoI, canvas)
│   ├── server/         @phantomwall/server       — HTTP middleware + framework adapters
│   ├── watermark/      @phantomwall/watermark    — Content DNA watermarking
│   ├── poison/         @phantomwall/poison       — Adversarial content generation
│   └── fragments/      @phantomwall/fragments    — Cryptographic content sharding
├── examples/           Express, Fastify, Koa examples
├── docs/               Architecture, API references, guides
└── configs/            Shared build/test configuration
```

## Dependencies

core has zero external dependencies. client/server depend on core. watermark/poison/fragments are standalone utilities used by server at runtime.

## Tech Stack

- TypeScript strict mode — no `any` types allowed
- Turborepo + pnpm workspaces
- tsup for building (CJS + ESM + DTS output)
- vitest for testing
- Node.js >=18

## Code Conventions

- Do not add comments unless the WHY is non-obvious
- Do not use `any` — use `unknown` and type-narrow
- Prefer composition over inheritance
- Use type-only imports: `import type { X } from '...'`
- Keep the client bundle under 12KB minified
- Detection plugins implement the `DetectionPlugin` interface
- Framework adapters are thin wrappers around the core middleware

## Protected Internals

Do not modify without explicit instruction:
- Scoring weights in `packages/core/src/scoring/scorer.ts`
- Default thresholds (40/60/75/90)
- PoI proof chain protocol in `packages/fragments/src/assembly/protocol.ts`
- Watermark encoding format in `packages/watermark/src/unicode/steganography.ts`

## Build & Test

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
```

## Adding Things

- **New detector**: Implement `DetectionPlugin` from `@phantomwall/core`, return `ThreatSignal | null`
- **New adapter**: Copy `packages/server/src/adapters/express.ts`, adapt to framework
- **New poison strategy**: Add to `packages/poison/src/strategy/`, register in `PoisonEngine`
- **New watermark layer**: Add to `packages/watermark/src/`, integrate in `WatermarkEngine`

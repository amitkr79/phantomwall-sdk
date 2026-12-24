# Phantomwall

Anti-AI-scraping SDK that protects web content from frontier model crawlers and automation bots. Framework-agnostic, self-hosted, zero-UX-friction.

## Architecture

Turborepo monorepo with pnpm workspaces. TypeScript strict mode throughout. tsup for package builds, vitest for tests.

### Package Dependency Graph

```
@phantomwall/core          ← base package, no external deps
  ├── @phantomwall/client  ← browser script, depends on core (types only)
  ├── @phantomwall/server  ← HTTP middleware, depends on core
  │     ├── uses @phantomwall/watermark
  │     ├── uses @phantomwall/poison
  │     └── uses @phantomwall/fragments
  │
@phantomwall/watermark     ← standalone utility, no cross-package deps
@phantomwall/poison        ← standalone utility, no cross-package deps
@phantomwall/fragments     ← standalone utility, no cross-package deps
```

### Packages

| Package | Purpose |
|---------|---------|
| `@phantomwall/core` | Detection engine, threat scoring, decision logic |
| `@phantomwall/client` | Browser script (~8KB): behavioral telemetry, PoI, canvas renderer, fragment assembler |
| `@phantomwall/server` | Framework-agnostic middleware with Express/Fastify/Koa/generic adapters |
| `@phantomwall/watermark` | Content DNA watermarking via zero-width unicode, synonym substitution, whitespace variation |
| `@phantomwall/poison` | Adversarial content generation — numeric, temporal, semantic mutation |
| `@phantomwall/fragments` | Cryptographic content sharding with AES-256-GCM and chained interaction proofs |

## Commands

```bash
pnpm install          # install all deps
pnpm build            # build all packages (respects dependency order)
pnpm test             # run all test suites
pnpm typecheck        # TypeScript type checking across all packages
pnpm lint             # prettier check
pnpm dev              # watch mode for all packages in parallel
pnpm size             # build + check all bundle size budgets
pnpm size-check       # check sizes (assumes already built)
pnpm analyze-deps     # check dependency policy compliance
pnpm changeset        # create a changeset for versioning
pnpm release          # build + publish via changesets
```

Build a single package:
```bash
pnpm build --filter=@phantomwall/core
pnpm build --filter=@phantomwall/server
```

## Key Design Decisions

- **Detection is plugin-based.** New detectors implement the `DetectionPlugin` interface from `@phantomwall/core`. The engine runs all registered plugins and aggregates their signals.
- **Scoring uses weighted signal aggregation with confidence adjustment.** Each signal has a weight (how important this signal type is) and a confidence (how sure we are about this specific reading). The scorer multiplies them.
- **Decision engine thresholds are configurable, not hardcoded.** Defaults: challenge at 40, degrade at 60, poison at 75, block at 90. Users tune these per their risk tolerance.
- **Server middleware is framework-agnostic.** The core middleware is a pure function. Adapters for Express, Fastify, Koa, and raw Node http are thin wrappers that map framework-specific request/response shapes.
- **Strict size budgets enforced by CI.** Client: 8KB min / 3KB gzip (critical — blocks merge). Server packages have relaxed but tracked budgets. See `docs/SIZE_BUDGET.md` and `configs/size-budget.json`. Run `pnpm size` to check.
- **Zero external runtime deps for client.** The client bundle is self-contained. Server packages use only Node.js built-ins. No lodash, no axios, no moment — ever.
- **Lazy loading for utility packages.** Watermark, poison, and fragments are loaded on-demand by the server middleware only when their protection mode is enabled.

## Code Conventions

- No comments unless the WHY is non-obvious (hidden constraint, workaround, surprising behavior).
- Strict TypeScript — no `any` types, no `ts-ignore`.
- Prefer composition over inheritance. The `Phantomwall` class uses plugins, not subclasses.
- No default exports except the client auto-init.
- Barrel exports via `index.ts` in each package and sub-module directory.

## Testing Strategy

- **Unit tests** live in each package alongside the source (`.test.ts` suffix).
- **Integration tests** in `@phantomwall/server` test the full request evaluation flow: HTTP request → detection → scoring → decision → response transformation.
- Use `vitest` with the shared config in `configs/vitest.shared.ts`.

## Do Not Change Without Discussion

These are stability-critical components. Changing them may break backward compatibility or alter security properties:

1. **Threat scoring algorithm weights** in `packages/core/src/scoring/scorer.ts` — the signal count multiplier and weighted average formula.
2. **Default thresholds** (40/60/75/90) — users depend on these defaults behaving consistently across versions.
3. **Proof-of-Interaction proof chain protocol** in `packages/fragments/src/assembly/protocol.ts` — the HMAC construction and verification logic. Changing this breaks existing client-server handshakes.
4. **Watermark encoding format** in `packages/watermark/src/` — the zero-width character mapping, synonym dictionary indices, and whitespace encoding. Changing these makes previously watermarked content undecodable.
5. **Client-server communication endpoints** (`/__phantomwall/proof`, `/__phantomwall/shard`) — changing routes breaks deployed client scripts.

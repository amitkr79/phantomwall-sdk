# Size Budget Policy

Phantomwall is a security SDK that runs on every page load. Every kilobyte we add costs real user experience. This document defines the hard budgets and rules.

## Budgets

| Package | Minified | Gzipped | Critical | Runs where |
|---------|----------|---------|----------|------------|
| `@phantomwall/client` | **8 KB** | **3 KB** | Yes | Browser — every visitor |
| `@phantomwall/core` | 15 KB | 5 KB | No | Server |
| `@phantomwall/server` | 20 KB | 7 KB | No | Server |
| `@phantomwall/watermark` | 10 KB | 4 KB | No | Server, on-demand |
| `@phantomwall/poison` | 8 KB | 3 KB | No | Server, on-demand |
| `@phantomwall/fragments` | 10 KB | 4 KB | No | Server, on-demand |

**Critical** means CI will block the merge if the budget is exceeded. Non-critical budgets produce warnings.

## The Client Budget is Non-Negotiable

`@phantomwall/client` ships to every visitor's browser. At **8 KB minified / 3 KB gzipped**, it loads in under 50ms on 3G connections. This is the hard ceiling — no exceptions.

If a feature would push the client over budget:
1. Can it run server-side instead?
2. Can it be lazy-loaded after the initial script?
3. Can existing code be optimized to make room?
4. If none of the above — the feature doesn't ship in the client.

## Dependency Rules

### Client Package
- **Zero external runtime dependencies.** The client must be fully self-contained.
- Internal `@phantomwall/core` imports are type-only (stripped at build time).
- Uses only browser-native APIs: `fetch`, `navigator.sendBeacon`, `WebCrypto`, `OffscreenCanvas`, `addEventListener`.

### Server Packages
- **Node.js built-ins only.** `crypto`, `dns`, `net`, `http`, `https`, `tls`, `zlib`, `stream`.
- Framework libraries (`express`, `fastify`, `koa`) are peer dependencies — not bundled.
- Cross-package `@phantomwall/*` imports are externalized — not duplicated in bundles.

### Forbidden Dependencies
These are never allowed anywhere in the monorepo:
- `lodash` / `underscore` — use native array/object methods
- `moment` / `date-fns` / `dayjs` — use native `Date` and `Intl`
- `axios` / `request` / `got` / `node-fetch` — use native `fetch` or `http`
- `chalk` / `winston` / `pino` — use `console` or let the user provide a logger
- `bluebird` / `rxjs` — use native promises and async/await
- `uuid` — use `crypto.randomUUID()` or `crypto.randomBytes()`

## Tree-Shaking

All packages export ESM. Package.json `sideEffects: false` enables bundler tree-shaking. The server package uses code-splitting so framework adapters are individually importable:

```ts
// Only loads the Express adapter, not Fastify/Koa code
import { expressAdapter } from '@phantomwall/server/express';
```

## Lazy Loading

The server middleware loads utility packages on-demand:
- `@phantomwall/watermark` — loaded only when `protection.watermarking` is enabled and the decision is `allow` or `monitor`
- `@phantomwall/poison` — loaded only when `protection.poisoning` is enabled and the decision is `poison`
- `@phantomwall/fragments` — loaded only when `protection.contentFragments` is enabled and the decision is `degrade`

A site using only fingerprinting and rate limiting never loads the watermark, poison, or fragment engines.

## Checking Sizes

```bash
pnpm size          # build + check all budgets
pnpm size-check    # check sizes (assumes already built)
pnpm analyze-deps  # check dependency policy
```

CI runs both checks on every PR and posts results as a comment.

## Rules for Contributors

1. Before adding any dependency, check its size with `npx packagephobia <name>`.
2. Before adding client-side code, run `pnpm size` and check the delta.
3. If the client budget is within 500 bytes of the limit, optimize before adding more.
4. Prefer native APIs over libraries. Always.
5. If you must add a utility, write it inline — a 20-line function is better than a 20 KB dependency.

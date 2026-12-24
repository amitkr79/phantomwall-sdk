# Contributing to Phantomwall

Thank you for your interest in contributing to Phantomwall. This guide covers the development workflow, coding standards, and submission process.

## Prerequisites

- Node.js >= 18
- pnpm 9+
- Git

## Setup

```bash
git clone <your-fork-url>
cd phantomwall-sdk
pnpm install
pnpm build
pnpm test
```

## Monorepo Structure

This project uses pnpm workspaces with Turborepo for orchestration. Each package under `packages/` is independently versioned and published.

**Dependency graph:**

```
@phantomwall/core          ← no internal dependencies
@phantomwall/client        ← depends on @phantomwall/core (types only)
@phantomwall/server        ← depends on @phantomwall/core
@phantomwall/watermark     ← standalone
@phantomwall/poison        ← standalone
@phantomwall/fragments     ← standalone
```

## Development Workflow

### Building

```bash
pnpm build           # Build all packages (respects dependency order)
pnpm build:core      # Build only @phantomwall/core
pnpm build:client    # Build only @phantomwall/client
pnpm build:server    # Build only @phantomwall/server
```

### Testing

```bash
pnpm test            # Run all tests
pnpm test:unit       # Unit tests only
pnpm test:integration # Integration tests only
```

### Linting and Type Checking

```bash
pnpm lint            # Prettier formatting check
pnpm typecheck       # TypeScript strict mode check
```

## Making Changes

1. Create a feature branch from `main`
2. Make your changes in the relevant package(s)
3. Add or update tests as needed
4. Run the full test suite: `pnpm test`
5. Run type checking: `pnpm typecheck`
6. Create a changeset: `pnpm changeset`
7. Submit a pull request

### Changesets

We use [changesets](https://github.com/changesets/changesets) for version management. When your PR changes public API or behavior, run `pnpm changeset` and follow the prompts to describe what changed and at what semver level.

## Coding Standards

- **TypeScript strict mode** — no `any`, no implicit returns, no unused variables
- **No runtime dependencies** in `@phantomwall/core` — it must remain zero-dependency
- **Client bundle size** — `@phantomwall/client` must stay under 12 KB minified (enforced by CI)
- **Framework agnostic** — core logic must never import framework-specific code
- **Stateless detection plugins** — plugins should not maintain internal state; session state belongs to the Phantomwall engine

## Adding a Detection Plugin

Implement the `DetectionPlugin` interface:

```typescript
import type { DetectionPlugin, PhantomwallSession, PhantomwallRequest, ThreatSignal } from '@phantomwall/core';

const myPlugin: DetectionPlugin = {
  name: 'my-custom-detector',
  weight: 0.5,
  async analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null> {
    // Your detection logic
    // Return null if no threat detected
    // Return a ThreatSignal if something is suspicious
  },
};
```

## Adding a Framework Adapter

Create a file in `packages/server/src/adapters/`. An adapter is a thin wrapper that:

1. Extracts `ip`, `method`, `url`, and `headers` from the framework's request object
2. Calls the core middleware
3. Applies the response (headers, status, body transformation) to the framework's response object

See `packages/server/src/adapters/express.ts` as a reference implementation.

## Security Considerations

- Never log or expose session keys, watermark seeds, or encryption keys
- Interaction proofs must be verified server-side, never trusted from the client
- Poisoned content must be plausible — obviously wrong data alerts the scraper operator
- TLS fingerprints are the highest-trust signal (can't be spoofed); user-agent is the lowest (trivially spoofed)

## Reporting Security Vulnerabilities

If you discover a security vulnerability in Phantomwall, please report it responsibly. Do not open a public issue. Instead, email the maintainers directly with details of the vulnerability.

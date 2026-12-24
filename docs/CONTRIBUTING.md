# Contributing to Phantomwall

## Getting Started

```bash
# Clone the repo
git clone <repo-url>
cd phantomwall-sdk

# Install dependencies
pnpm install

# Build all packages
pnpm build

# Run tests
pnpm test
```

## Development Workflow

1. **Fork** the repository and create a branch from `main`.
2. **Make your changes** in the relevant package(s).
3. **Run the full check suite** before submitting:
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm build
   pnpm test
   ```
4. **Create a changeset** to document your change for the changelog:
   ```bash
   pnpm changeset
   ```
   Select the affected packages and describe what changed.
5. **Open a Pull Request** against `main`.

## Project Structure

```
phantomwall-sdk/
├── packages/
│   ├── core/          # Detection engine, scoring, types
│   ├── client/        # Browser script
│   ├── server/        # HTTP middleware + framework adapters
│   ├── watermark/     # Content DNA watermarking
│   ├── poison/        # Adversarial content generation
│   └── fragments/     # Cryptographic content sharding
├── examples/          # Usage examples per framework
├── docs/              # Documentation
├── configs/           # Shared build/test configuration
└── .github/           # CI workflows
```

## Package-Specific Development

Each package has its own build and test commands:

```bash
cd packages/core
pnpm build       # build this package
pnpm test        # run this package's tests
pnpm dev         # watch mode
```

Or from the root using Turbo filters:

```bash
pnpm build --filter=@phantomwall/core
pnpm test --filter=@phantomwall/server
```

## Code Style

- **Formatter**: Prettier (runs in CI).
- **Types**: TypeScript strict mode. No `any`. No `ts-ignore`.
- **Comments**: Only when the WHY is non-obvious. Never describe what code does — make names clear instead.
- **Exports**: Named exports only (exception: client auto-init default export). Barrel `index.ts` in each module directory.

## Versioning

We use [Changesets](https://github.com/changesets/changesets) for versioning and changelogs.

- `pnpm changeset` — create a changeset describing your change.
- Select `patch` for bug fixes, `minor` for new features, `major` for breaking changes.
- Changesets are committed with your PR and consumed during release.

## Pull Request Guidelines

Your PR description should answer:

1. **What changed?** — Brief summary of the modification.
2. **Why?** — The motivation: bug report, feature request, performance issue, security concern.
3. **How to test?** — Steps to verify the change works. Include relevant commands or scenarios.

Keep PRs focused. One feature or fix per PR. If your change touches multiple packages, that's fine — but it should serve a single purpose.

## Security

If you discover a security vulnerability, **do not** open a public issue. Email the maintainers directly. See SECURITY.md (if present) for contact details.

When contributing detection or protection features, consider:
- Can this be bypassed trivially? Document the threat model.
- Does this affect the client bundle size? Check with `pnpm build --filter=@phantomwall/client`.
- Does this change the proof chain protocol or watermark encoding? These require a major version bump.

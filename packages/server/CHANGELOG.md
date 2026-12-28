# @phantomwall/server

## 0.2.1

### Patch Changes

- a574f58: - Add comprehensive, developer-friendly READMEs for `@phantomwall/admin`, `@phantomwall/core-edge`, `@phantomwall/otel`, and the Go, Python, and Ruby SDKs.
  - Update `@phantomwall/server` README with corrected adapter export names (`expressPhantomwall`, `fastifyPhantomwall`, `koaPhantomwall`, `genericPhantomwall`, plus Hono, Next.js, NestJS, H3, Nuxt, Elysia), v0.2.0 production config (`dryRun`, `routeFailPolicies`, `agentAuth` RFC 9421, `debugHeaders`, `trustTlsHeaders`), and Go/Python/Ruby quick-start examples.

## 0.2.0

### Minor Changes

- - **Phase 10 (Security Hardening):** Remove UA-only Googlebot bypass in `@phantomwall/core` (require explicit server-verified `verifiedSearchBot: true`), gate TLS fingerprint headers behind opt-in `trustTlsHeaders: true`, tighten WebSocket/multipart middleware skips (with rate limiting first), add `ChallengeNonceStore` replay protection & `verifyPoW`, upgrade `FragmentDeliveryManager` with PoW-bound sequential proofs and HKDF key separation, and default `debugHeaders: false` for OpSec.
  - **Phase 11 (Production Reliability):** Wire unified `SessionStore` hydration/persistence across middleware endpoints, bound core sessions / `SlidingWindowLimiter` / `poisonedContentHashes` with LRU eviction, replace regex HTML shapeshifting with a zero-dependency O(n) linear-time HTML tokenizer preserving framework hydration attributes, and add `dryRun` shadow mode, per-route `routeFailPolicies` (`open` | `closed`), and expanded OpenTelemetry stage hooks.
  - **Phase 12 (Research-Grade Differentiation):** Add `computeJA4H` & `analyzeProtocolConsistency` (TLS↔UA↔Client-Hints↔HTTP/2), `collectIntegritySignals` & non-extractable ECDSA P-256 `AttestationSigner`, Anti-Vision v2 (`splitFramesNPhaseRGBA` 3/4-phase secret sharing + kinematics-gated `SpotlightCompositor`), RFC 9421 Web Bot Auth (`AgentKeyRegistry`, `signWebBotAuthRequest`, `verifyWebBotAuth`, `agentAuth` middleware option), `SECURITY.md`, and `pnpm bench:redteam`.

### Patch Changes

- Updated dependencies
  - @phantomwall/core@0.2.0

## 0.1.2

### Patch Changes

- Updated dependencies [be9d8bc]
  - @phantomwall/core@0.1.2

## 0.1.1

### Patch Changes

- 466134b: - `@phantomwall/poison`: preserve decimal trailing zeros when `roundToSamePrecision` is enabled, and only apply the 5-digit ZIP-code exclusion to non-decimal integers so prices like `$369.00` are poisoned.
  - `@phantomwall/server`: mark the Fastify plugin with `Symbol.for('skip-override')` so the `onRequest` hook applies to routes registered outside the plugin scope.

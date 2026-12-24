# @phantomwall/core

## 0.2.0

### Minor Changes

- - **Phase 10 (Security Hardening):** Remove UA-only Googlebot bypass in `@phantomwall/core` (require explicit server-verified `verifiedSearchBot: true`), gate TLS fingerprint headers behind opt-in `trustTlsHeaders: true`, tighten WebSocket/multipart middleware skips (with rate limiting first), add `ChallengeNonceStore` replay protection & `verifyPoW`, upgrade `FragmentDeliveryManager` with PoW-bound sequential proofs and HKDF key separation, and default `debugHeaders: false` for OpSec.
  - **Phase 11 (Production Reliability):** Wire unified `SessionStore` hydration/persistence across middleware endpoints, bound core sessions / `SlidingWindowLimiter` / `poisonedContentHashes` with LRU eviction, replace regex HTML shapeshifting with a zero-dependency O(n) linear-time HTML tokenizer preserving framework hydration attributes, and add `dryRun` shadow mode, per-route `routeFailPolicies` (`open` | `closed`), and expanded OpenTelemetry stage hooks.
  - **Phase 12 (Research-Grade Differentiation):** Add `computeJA4H` & `analyzeProtocolConsistency` (TLS↔UA↔Client-Hints↔HTTP/2), `collectIntegritySignals` & non-extractable ECDSA P-256 `AttestationSigner`, Anti-Vision v2 (`splitFramesNPhaseRGBA` 3/4-phase secret sharing + kinematics-gated `SpotlightCompositor`), RFC 9421 Web Bot Auth (`AgentKeyRegistry`, `signWebBotAuthRequest`, `verifyWebBotAuth`, `agentAuth` middleware option), `SECURITY.md`, and `pnpm bench:redteam`.

## 0.1.2

### Patch Changes

- be9d8bc: - `@phantomwall/core`: make `header_order_anomaly` platform-agnostic by skipping header-order scoring when headers are alphabetically sorted (Fetch API `Headers()`) or proxied without hop-by-hop `connection` (`x-forwarded-for` present without `connection`), preventing false-positive `score=70` (`degrade`) on real browsers across any host or reverse proxy.

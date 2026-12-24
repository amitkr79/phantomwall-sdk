# Phantomwall Shared Wire Protocol Specification (v1.0)

This document is the authoritative contract implemented by **every** Phantomwall server SDK (TypeScript, Go, Python, Ruby) so they interoperate seamlessly with `@phantomwall/client` and produce **identical threat assessments** for identical inputs.

---

## 1. Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/__phantomwall/init` | Session cookie (optional) | Returns `{ sessionId, shapeshifter?, challenge? }`. |
| `POST` | `/__phantomwall/proof` | `__phantomwall_sid` cookie | Submits behavioral `InteractionProof` (`204 No Content`). |
| `GET` | `/__phantomwall/shard` | `__phantomwall_sid` cookie | Returns shard metadata (`totalShards`, `shardSizes`, `firstChallenge`). |
| `POST` | `/__phantomwall/shard` | `__phantomwall_sid` cookie | Requests next sequential shard (`{ shardIndex, interactionProof? }`). |
| `POST` | `/__phantomwall/verify` | `Authorization: Bearer <adminToken>` | Checks `{ contentHash }` or `{ content }` → `{ hash, poisoned }`. |
| `GET` | `/__phantomwall/health` | Public | Returns `{ status: "ok" \| "degraded", uptime, activeSessions, circuitBreakerOpen, version }`. |
| `GET` | `/__phantomwall/metrics` | Opt-in (`enableMetrics`) | Prometheus `0.0.4` text exposition. |
| `*` | `/__phantomwall/admin/*` | `Authorization: Bearer <apiKey>` or `X-API-Key` | Admin REST API (sessions, threats, config, allowlist, watermarks, poison, GDPR). |

## 2. Cookies & Headers

- **Session cookie:** `__phantomwall_sid=<hex>; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800`
- **PoI cache cookie:** `__phantomwall_poi=<sessionId>.<expiresAtMs>.<hmacHex>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900`
- **Inbound TLS headers (checked in order):** `x-ja4-hash`, `x-ja3-hash`, `x-tls-fingerprint`, `cf-ja3-hash`, `x-forwarded-tls-fingerprint`
- **Outbound headers:**
  - `X-Phantomwall-Session`: session ID
  - `X-Phantomwall-Score`: integer `0..100`
  - `X-Phantomwall-Action`: `allow | monitor | challenge | degrade | poison | block`
  - `X-Phantomwall-SEO`: `verified:<bot>:<dns|asn>` or `unverified`
  - `X-Phantomwall-Bypass`: `circuit_breaker | detection_timeout | detection_error`

## 3. Shared Fingerprint Database (`fingerprints.json`)

All SDKs load `packages/core/src/data/fingerprints.json` (validated against `fingerprints.schema.json`):

```json
{
  "version": "1.0.0",
  "updatedAt": "2026-12-23",
  "entries": [
    {
      "id": "gptbot",
      "name": "GPTBot",
      "category": "ai_scraper",
      "patterns": { "userAgent": ["GPTBot"], "headers": { "accept": "text/html" } },
      "confidence": 0.95,
      "source": "openai.com/gptbot"
    }
  ]
}
```

- User-agent matching uses a **case-insensitive substring Trie**.
- If multiple patterns match, pick the entry with the highest `confidence`.
- If a required `patterns.headers[name]` header is present and does not contain the expected substring (case-insensitive), multiply confidence by `0.8`.
- Signal weight: `0.5` for `search_engine`, `1.0` for all other bot categories.

## 4. Threat Scoring Formula (Exact Parity)

Given signals `S = [s_1, ..., s_n]`, where each signal has `weight` (`0..1`), `confidence` (`0..1`), and numeric `signalScore`:

- `signalScore` is taken from `value.patternScore`, `value.score`, or `value.anomalyScore` if present; otherwise `signal.weight`.
- `effectiveWeight = weight * confidence`
- `baseScore = (sum(signalScore * effectiveWeight) / sum(effectiveWeight)) * 100`
- `countMultiplier = min(1.3, 1 + (n - 1) * 0.1)`
- `score = min(100, round(baseScore * countMultiplier))`

### Threat Levels
- `>= 90`: `critical`
- `>= 70`: `high`
- `>= 45`: `medium`
- `>= 20`: `low`
- `< 20`: `none`

### Default Decision Thresholds
- `>= 90`: `block`
- `>= 75` (if poisoning enabled): `poison`
- `>= 60`: `degrade`
- `>= 40` (if PoI enabled): `challenge`
- `>= 15`: `monitor`
- `< 15`: `allow`

## 5. Signed PoI Challenge & Proof Chain

- **Challenge signature:** `HMAC-SHA256(secret, "{id}:{sessionId}:{difficulty}:{nonce}:{level}:{issuedAt}:{expiresAt}:{requiredProofTypesCSV}")`
- **Proof token cookie:** `HMAC-SHA256(secret, "poi-token:{sessionId}.{expiresAtMs}")`
- **Constant-time verification required** in all languages (`timingSafeEqual` / `hmac.Equal` / `hmac.compare_digest` / `OpenSSL.fixed_length_secure_compare`).
- **Shard key derivation:** `HKDF-SHA256(ikm=sessionKey, salt=32 zero bytes, info="phantomwall:shard:{index}:{prevProofHash}", length=32)` with AES-256-GCM (12-byte IV, 16-byte tag).

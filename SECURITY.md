# PhantomWall SDK Security Policy & Threat Model

PhantomWall is a defense-in-depth anti-scraping and AI-agent gateway SDK. We welcome reproducible research reports from security researchers, red-teamers, and AI-agent builders.

## Threat Model

| Tier | Adversary Profile | Examples | Primary Defenses |
| --- | --- | --- | --- |
| **Tier 1** | Simple HTTP clients & scrapers | `curl`, `python-requests`, `wget`, `Scrapy`, `GPTBot` (unsigned) | Trie UA/header fingerprinting, JA4H, rate analysis, JS PoW gate |
| **Tier 2** | Spoofed-header & TLS-impersonating bots | `curl-impersonate`, fake `Googlebot`, fake `Upgrade: websocket` | Server-verified rDNS/fDNS/ASN, TLS↔UA↔Client-Hints↔H2 consistency engine, strict protocol upgrade validation |
| **Tier 3** | Headless & stealth browser automation | `playwright`, `patchright`, `puppeteer-extra-stealth`, `camoufox`, `nodriver` | Environment probes, prototype integrity checks (`collectIntegritySignals`), non-extractable ECDSA P-256 attestation, SapiMouse GBDT kinematics |
| **Tier 4** | AI browser-operating & VLM agents | `browser-use`, `Operator`, `Computer Use`, screenshot-averaging VLMs | Click-agent detector, PoW-bound sequential AES-256-GCM shards, Anti-Vision v2 (3-phase zero-sum secret sharing + kinematics-gated spotlight), RFC 9421 Web Bot Auth |

## Security Boundaries & Production Requirements

1. **Trusted Proxy Headers**: Client IP extraction (`X-Forwarded-For` rightmost hop / platform headers) and TLS/H2 fingerprint headers (`x-ja4-hash`, `cf-ja3-hash`, `x-h2-fingerprint`) **must not** be trusted from untrusted public clients. `trustTlsHeaders` defaults to `false`.
2. **Search-Bot Verification**: Raw `User-Agent` strings are never trusted for allowlisting. Only set `verifiedSearchBot: true` after reverse+forward DNS (or verified ASN) checks performed by a trusted server/edge layer.
3. **Key Separation**: `poiSecret` must be a high-entropy server-only secret. Feature subkeys (fragment encryption, PoI signing) are derived via HKDF and never exposed in HTML attributes.
4. **OpSec Mode**: Diagnostic headers (`X-Phantomwall-Session`, `X-Phantomwall-Action`, `X-Phantomwall-Bypass`, `X-Phantomwall-SEO`, `X-Phantomwall-Shadow`, `X-Phantomwall-Agent`) are suppressed by default (`debugHeaders: false`).
5. **Dual-Track AI Agent Authorization**: Legitimate AI agents should authenticate using **RFC 9421 HTTP Message Signatures (Web Bot Auth)** rather than spoofing browser fingerprints.

## Responsible Disclosure

If you find a bypass, vulnerability, or false-positive regression:

1. **Do not** run destructive DoS/load attacks against public challenge infrastructure.
2. Provide a minimal reproducible PoC using the template below.
3. Report via GitHub Security Advisories (private vulnerability reporting) or the challenge site's bypass submission form.

### Researcher PoC Submission Template

```markdown
- **Target Layer / Route**: (e.g., core scoring, /__phantomwall/shard, /challenge/anti-vision)
- **Tool / Framework & Version**: (e.g., curl-impersonate 0.6, patchright 1.49, custom VLM agent)
- **Expected vs Actual Result**: (score/action/HTTP status observed)
- **Minimal Repro Script**: (exact command or self-contained script)
- **Mitigation Idea (optional)**:
```

## Automated Red-Team Regression Benchmark

Run the zero-network adversarial benchmark suite from `sdk/`:

```bash
pnpm bench:redteam
```

It validates TPR, FPR, and p99 latency across Tier 1–4 attack scenarios and legitimate baselines.

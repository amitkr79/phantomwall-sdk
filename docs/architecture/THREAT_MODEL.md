# Phantomwall — Threat Model

## Adversaries

### Tier 1: Naive Bots
- Simple HTTP clients (curl, requests, axios)
- No JavaScript execution
- Static headers, no TLS variation
- **Detection**: Fingerprint analysis alone catches 99%+
- **Response**: Block or poison

### Tier 2: Headless Browsers
- Puppeteer, Playwright, Selenium
- Full JS execution
- Detectable via TLS fingerprint, missing APIs, timing
- **Detection**: TLS + behavioral + fingerprint
- **Response**: Challenge, then degrade

### Tier 3: Stealth Automation
- Patched headless browsers (puppeteer-extra-stealth)
- Residential proxies, rotating IPs
- Attempts to mimic human behavior
- **Detection**: Behavioral deep analysis (timing entropy, scroll physics)
- **Response**: Degrade + fragment + watermark

### Tier 4: AI-Powered Scrapers
- Use vision models to read canvas content
- Can solve simple challenges
- Expensive per-page but potentially high value
- **Detection**: Rate patterns, interaction proof chains
- **Response**: Poison (makes scraped data unreliable)

### Tier 5: AI Training Crawlers
- GPTBot, ClaudeBot, Google-Extended, CCBot
- Usually respect robots.txt (but not guaranteed)
- High volume, systematic
- **Detection**: User-agent + TLS fingerprint
- **Response**: Configurable — block, poison, or allow

## Attack Vectors vs. Defenses

| Attack Vector              | Defense Layer              | Bypass Difficulty |
|---------------------------|---------------------------|-------------------|
| Direct HTTP scraping      | Fingerprint + TLS         | Trivial to detect |
| Headless browser          | Behavioral + TLS          | Moderate          |
| Stealth headless          | PoI + behavioral entropy  | Hard              |
| Proxy rotation            | Behavioral (per-session)  | Hard              |
| CAPTCHA solving services  | PoI (not CAPTCHA)         | N/A               |
| Vision-based scraping     | Poison + watermark        | Economic barrier  |
| Replay attacks            | Session-bound proofs      | Hard              |
| Content theft post-scrape | Watermark forensics       | Traceable         |

## Trust Boundaries

```
┌─ Untrusted ──────────────────────────────┐
│  Incoming HTTP request                    │
│  Client-reported behavioral data          │
│  User-agent string                        │
└──────────────┬───────────────────────────┘
               │ Verification layer
┌──────────────▼───────────────────────────┐
│  TLS fingerprint (can't be spoofed)      │
│  Reverse DNS (verified server-side)      │
│  Interaction proof chain (crypto-bound)  │
└──────────────┬───────────────────────────┘
               │ Trusted after verification
┌──────────────▼───────────────────────────┐
│  Session state                            │
│  Threat score                             │
│  Content delivery decision                │
└───────────────────────────────────────────┘
```

## Assumptions

1. TLS fingerprints cannot be spoofed without modifying the TLS library
2. WebCrypto API provides sufficient entropy for proof generation
3. Canvas rendering is not trivially reversible to DOM
4. Economic costs of sophisticated attacks scale linearly with pages
5. Watermarks survive casual copying but not targeted removal

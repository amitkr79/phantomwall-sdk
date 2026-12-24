# Phantomwall — System Architecture

## Overview

Phantomwall is a framework-agnostic, anti-AI-scraping SDK that protects web content
through layered detection and response mechanisms. Unlike traditional bot
protection (Cloudflare, DataDome) which acts as a gatekeeper, Phantomwall ensures
content never exists in a scrapable form.

## Architecture Diagram

```
                    ┌─────────────────────────────────┐
                    │          Incoming Request         │
                    └──────────────┬──────────────────┘
                                   │
                    ┌──────────────▼──────────────────┐
                    │      @phantomwall/server middleware     │
                    │  ┌───────────────────────────┐   │
                    │  │  TLS Fingerprint (JA4)    │   │
                    │  │  DNS Verification         │   │
                    │  │  Rate Limiter             │   │
                    │  └───────────┬───────────────┘   │
                    └──────────────┬──────────────────┘
                                   │
                    ┌──────────────▼──────────────────┐
                    │         @phantomwall/core               │
                    │  ┌─────────────────────────────┐ │
                    │  │     Detection Plugins        │ │
                    │  │  • Behavioral Analysis       │ │
                    │  │  • HTTP Fingerprinting       │ │
                    │  │  • Rate Pattern Analysis     │ │
                    │  │  • TLS Fingerprinting        │ │
                    │  │  • Custom Plugins            │ │
                    │  └───────────┬─────────────────┘ │
                    │  ┌───────────▼─────────────────┐ │
                    │  │     Threat Scorer            │ │
                    │  │  Weighted signal aggregation │ │
                    │  └───────────┬─────────────────┘ │
                    │  ┌───────────▼─────────────────┐ │
                    │  │     Decision Engine          │ │
                    │  │  allow│challenge│degrade│    │ │
                    │  │  poison│block│monitor        │ │
                    │  └───────────┬─────────────────┘ │
                    └──────────────┬──────────────────┘
                                   │
              ┌────────────────────┼────────────────────┐
              │                    │                     │
    ┌─────────▼──────┐  ┌────────▼────────┐  ┌────────▼────────┐
    │  allow/monitor  │  │   challenge     │  │  degrade/poison │
    │  Normal HTML +  │  │  PoI required   │  │  Canvas render  │
    │  watermark +    │  │  before content  │  │  + fragments    │
    │  shapeshifted   │  │  is served      │  │  + poisoned     │
    │  DOM            │  │                 │  │  content        │
    └─────────┬──────┘  └────────┬────────┘  └────────┬────────┘
              │                   │                     │
              └────────────┬──────┘─────────────────────┘
                           │
              ┌────────────▼─────────────────────┐
              │        @phantomwall/client (browser)    │
              │  • Behavioral telemetry           │
              │  • PoI solver                     │
              │  • Fragment assembler             │
              │  • Canvas renderer                │
              │  • Shapeshifter mapper            │
              └──────────────────────────────────┘

## Content Delivery Modes

### Mode: `normal`
Standard HTML delivery with DOM shapeshifting and watermarking.
Best for: Sites that need maximum compatibility.

### Mode: `canvas`
All content rendered to HTML5 Canvas. No readable DOM.
Best for: SaaS dashboards, banking portals, internal tools.

### Mode: `fragmented`
Content split into encrypted shards, assembled client-side.
Best for: Premium content, paid articles, sensitive data.

### Mode: `hybrid` (recommended)
Verified search bots get clean HTML for SEO.
Everyone else gets canvas/fragmented content.
Best for: E-commerce, news, any SEO-dependent site.

## Detection Pipeline

Signals flow through detection plugins, each producing a ThreatSignal
with a weight (importance) and confidence (certainty). The scorer
aggregates signals using weighted averaging with confidence adjustment.

Signal count multiplier ensures that multiple weak signals compound
into a strong threat assessment.

## Decision Thresholds (default)

| Score Range | Action      | Description                        |
|-------------|-------------|------------------------------------|
| 0-14        | allow       | Clean traffic                      |
| 15-39       | monitor     | Log and watch                      |
| 40-59       | challenge   | Require proof-of-interaction       |
| 60-74       | degrade     | Canvas render, fragment content    |
| 75-89       | poison      | Serve adversarial content          |
| 90-100      | block       | Hard block                         |

## Security Properties

1. **No single point of bypass** — 5 independent detection layers
2. **Economic deterrent** — scraping cost per page: ~$0.50 vs ~$0.0001
3. **Graceful degradation** — real users never see friction
4. **Adversarial resilience** — poisoning makes scraped data unreliable
5. **Forensic tracing** — watermarks identify leaked content sources
```

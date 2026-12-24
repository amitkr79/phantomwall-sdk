# Fingerprint Database Changelog

All notable changes to `packages/core/src/data/fingerprints.json` are documented in this file.

## [1.0.0] — 2026-12-23

### Added
- Initial versioned fingerprint database with **52 entries**:
  - **AI Scrapers (16)**: GPTBot, ChatGPT-User, ClaudeBot, Claude-Web, Anthropic, CCBot, Google-Extended, PerplexityBot, Bytespider, Applebot-Extended, Meta-ExternalAgent, FacebookBot, cohere-ai, Diffbot, Amazonbot, YouBot
  - **Headless Browsers (10)**: HeadlessChrome, PhantomJS, Puppeteer, Playwright, Selenium, Nightmare, CasperJS, SlimerJS, HtmlUnit, Splash
  - **HTTP Clients / CLI Tools (10)**: curl, Wget, HTTPie, python-requests, Go-http-client, Java HTTP Client, Apache-HttpClient, node-fetch, axios, got
  - **Distributed Bots & Search Crawlers (16)**: Scrapy, Nutch, MJ12bot, AhrefsBot, SemrushBot, and remaining seed entries
- Validated against `fingerprints.schema.json`.

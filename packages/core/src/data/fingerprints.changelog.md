# Fingerprint Database Changelog

All notable changes to `packages/core/src/data/fingerprints.json` are documented in this file.

## [1.1.0] — 2026-12-24

### Added
- Expanded fingerprint database from **52 → 200 verified entries** (+148 additions):
  - **AI Scrapers, Search Bots & User Fetchers (68 total, +52)**: OAI-SearchBot, ChatGPT-Agent, OpenAI Operator, Claude-SearchBot, Claude-User, Perplexity-User, Meta-ExternalFetcher, Meta-WebIndexer, Google-CloudVertexBot, Google-Agent, Gemini-Deep-Research, MistralAI-User, cohere-training-data-crawler, DuckAssistBot, AI2Bot, Firecrawl, Crawl4AI, Browser-Use, Stagehand, Jina Reader, ExaBot, TavilyBot, KagiBot, DeepSeekBot, GrokBot, DevinBot, ManusBot, LlamaIndex, LangChain, and more
  - **Headless Browsers & Automation (37 total, +27)**: Chrome-Lighthouse, Playwright Test, Puppeteer Core, Cypress, WebdriverIO, ChromeDriver, GeckoDriver, undetected-chromedriver, Camoufox, Browserbase, Browserless, Steel Browser, ScrapingBee, ZenRows, Zyte, Apify, BrightData, Oxylabs, HeadlessFirefox/Edge, wkhtmltopdf, WeasyPrint, etc.
  - **HTTP Clients & CLI Tools (52 total, +42)**: python-httpx, aiohttp, urllib3, PycURL, curl_cffi, BeautifulSoup, cloudscraper, superagent, Deno, Bun, GuzzleHttp, libwww-perl, Faraday, reqwest, ureq, hyper, Colly, go-resty, jsoup, RestSharp, PowerShell, aria2, HTTrack, PostmanRuntime, Insomnia, libcurl, k6, ApacheBench, wrk, hey, etc.
  - **Distributed Scrapers, SEO & Security Scanners (37 total, +27)**: Screaming Frog, Sitebulb, DataForSeoBot, SeznamBot, serpstatbot, SeobilityBot, rogerbot, Heritrix, archive.org_bot, CensysInspect, zgrab, masscan, sqlmap, Nikto, Nuclei, Nmap Scripting Engine, gobuster, ffuf, DirBuster, BurpCollaborator, Acunetix, etc.
  - **Search Engines (6 total)**: Googlebot, Bingbot, YandexBot, Baiduspider, DuckDuckBot, Slurp
- Validated zero duplicate IDs, zero duplicate patterns, and zero false positives across 10 major desktop/mobile browser UAs (`120` simulated human sessions passed).
- Added companion ML models in `src/data/`: `behavior-model.json` (baseline logistic regression) and `kinematic-model-gbdt.json` (20-tree depth-3 GBDT trained on SapiMouse human bursts).

## [1.0.0] — 2026-12-23

### Added
- Initial versioned fingerprint database with **52 entries**:
  - **AI Scrapers (16)**: GPTBot, ChatGPT-User, ClaudeBot, Claude-Web, Anthropic, CCBot, Google-Extended, PerplexityBot, Bytespider, Applebot-Extended, Meta-ExternalAgent, FacebookBot, cohere-ai, Diffbot, Amazonbot, YouBot
  - **Headless Browsers (10)**: HeadlessChrome, PhantomJS, Puppeteer, Playwright, Selenium, Nightmare, CasperJS, SlimerJS, HtmlUnit, Splash
  - **HTTP Clients / CLI Tools (10)**: curl, Wget, HTTPie, python-requests, Go-http-client, Java HTTP Client, Apache-HttpClient, node-fetch, axios, got
  - **Distributed Bots & Search Crawlers (16)**: Scrapy, Nutch, MJ12bot, AhrefsBot, SemrushBot, and remaining seed entries
- Validated against `fingerprints.schema.json`.

# Phantomwall — Plain-English Concept Guide

> **Why this file exists:** Zero jargon, zero overwhelming code. Every time Phantomwall adds a feature, this file explains **what it is**, **why we need it**, **how it works**, and **which file owns it**.

---

## The Big Picture (30-Second Version)

Most bot blockers (like Cloudflare or CAPTCHAs) act like a **security guard at a museum door**:
- If you pass the check, you walk inside and get the **raw, clean painting** (HTML/data).
- Once a clever thief sneaks past the guard, they steal everything for free.

**Phantomwall protects the painting itself**, not just the door:
1. It **watches how you behave** continuously (not just once at the door).
2. If you look suspicious, it can **scramble the page structure**, **draw text as pixels**, **lock the page into encrypted puzzle pieces**, **silently give you slightly wrong numbers**, or **hide an invisible tracking tag** inside the text.
3. Even if a thief sneaks past detection, stealing useful data becomes slow, expensive, and unreliable.

### One Request's Journey

```text
Visitor opens your website
        │
        ▼
[1] Quick Safety Checks (Rate limit, WebSocket/upload skip, Circuit breaker)
        │
        ▼
[2] Detection (Is this a real human, a good search bot, or a scraper?)
    • Known bot name? (User-Agent + Trie lookup)
    • Handshake match? (TLS JA3/JA4)
    • Request pattern? (Speed, repetition, pagination)
    • Human movement? (Scroll speed, mouse curves, pauses)
        │
        ▼
[3] Threat Score (0 to 100) → Decision
    • 0–39:  allow / monitor  (serve normal page + invisible watermark)
    • 40–59: challenge        (ask browser for proof of real interaction)
    • 60–74: degrade          (shapeshift DOM / canvas / encrypted fragments)
    • 75–89: poison           (serve subtly wrong prices/dates/words)
    • 90+:   block            (403 Forbidden)
```

---

## Phase 1 — Detection Engine (Figuring Out Who Is Visiting)

### 1. Ring Buffer (`packages/core/src/utils/ring-buffer.ts`)
- **What:** A fixed-size list that overwrites the oldest item when full.
- **Analogy:** A security camera loop that keeps the last 24 hours of footage instead of buying new hard drives forever.
- **Why we need it:** If a user stays on your page for 5 hours moving their mouse, storing every event in a normal array would slowly eat all your server's RAM and crash it. A ring buffer uses the exact same tiny amount of memory forever.

### 2. Behavioral Analysis (`packages/core/src/detection/behavioral.ts`)
- **What:** Checks *how* a visitor scrolls, moves the mouse, and pauses between actions.
- **Analogy:** Telling a human driver apart from cruise control. Humans slow down smoothly before stopping; bots move at exact constant speed or jump instantaneously.
- **3 checks it runs:**
  - **Scroll physics:** Real thumb/wheel scrolls slow down naturally because of friction. Bots jump in straight, flat steps.
  - **Mouse kinematics:** Real hands wobble slightly in curves. Bots move in robotic straight lines.
  - **Timing entropy:** Humans pause randomly (`120ms`, `480ms`, `95ms`). Bots act like a metronome (`100ms`, `100ms`, `100ms`).
- **Why we need it:** Bots can easily fake their name (`User-Agent`), but faking natural human movement continuously is much harder and more expensive.

### 3. Fingerprint Database & Trie (`packages/core/src/data/fingerprints.json`, `trie.ts`)
- **What:** A list of 52 known bots (like `GPTBot`, `ClaudeBot`, `curl`, `Puppeteer`, `Scrapy`) stored in a fast lookup tree called a **Trie**.
- **Analogy:** Instead of checking 52 names one by one down a list on every visitor, a Trie checks letter-by-letter like a phonebook index.
- **Why we need it:** Checking thousands of requests per second must stay super fast (`0.024 ms` per check). Also, `fingerprints.schema.json` checks the DB format so a typo can't break production, and `updateFingerprints()` lets you add new bots without restarting the server.

### 4. TLS Fingerprinting — JA3 & JA4 (`tls-fingerprint.ts`, `tls-client-hello.ts`)
- **What:** When a browser connects over HTTPS, it sends an opening greeting called a **ClientHello** listing which encryption languages it supports.
- **Analogy:** Even if someone wears a fake name tag saying "I am Chrome," their *accent* (the encryption handshake) gives away whether they are actually Python, Go, `curl`, or Puppeteer.
- **Why we have JA3 and JA4:**
  - **JA3** turns the handshake into an MD5 fingerprint (classic industry standard).
  - **JA4** is the newer, smarter version that handles modern browsers that randomize the order of their greetings.
  - **GREASE stripping:** Browsers toss random fake numbers into the handshake on purpose to test servers; our parser ignores those fake numbers so fingerprints stay consistent.
- **Why we need it:** Spoofing a `User-Agent` header takes 1 second; spoofing a real Chrome TLS handshake is very hard.

### 5. Rate & Pattern Analysis (`rate-analysis.ts`, `rate-limit-store.ts`, `sliding-window.ts`)
- **What:** Spots *robotic browsing patterns* and limits how fast someone can hit your site.
- **Analogy:** A human wanders around a bookstore (Home → About → Product → Cart). A scraper reads every single page strictly in order (Page 1 → Page 2 → Page 3 → Page 4) every 0.5 seconds.
- **Sliding Window Fix:** We fixed a subtle bug where brand-new requests in the current time bucket were accidentally multiplied by a number near `0`, letting users slip past the limit. Now fresh requests always count as `1`.
- **RateLimitStore (In-Memory vs Redis):** If you run 1 server, counting in RAM works. If you run 10 servers behind a load balancer, they need a shared notebook (**Redis**) so a bot can't hit each server separately.

### 6. Plugin System (`packages/core/src/engine/phantomwall.ts`)
- **What:** Lets you plug in your own custom checks (like blocking a specific country or API key rule) without editing Phantomwall's core code.
- **Key safety ideas:**
  - **5 lifecycle hooks:** `onRegister`, `onRequest`, `analyze`, `onDecision`, `onDestroy` — run at predictable moments.
  - **Parallel + timeout:** Custom plugins run side-by-side (`Promise.allSettled`) with a timer (`clearTimeout` cleans it up when done) so one slow plugin doesn't freeze your site.
  - **Error isolation:** If your custom plugin crashes, Phantomwall catches the error, counts it in metrics, and keeps serving visitors normally.

---

## Phase 2 — Response Transformation (Protecting the Content Itself)

### 7. DOM Shapeshifting (`packages/server/src/transform/shapeshifter.ts`)
- **What:** Renames your HTML CSS classes, IDs, and custom `data-*` attributes into random-looking codes (e.g., `.product-price` → `.pw_k9f2a`) and updates your `<style>` rules to match.
- **Analogy:** Changing the street names and house numbers on a map for every single visitor, while giving *their* browser the matching legend so everything still looks identical on screen.
- **Why we need it:** Most scrapers use fixed instructions like *"grab the text inside `.product-price`"*. When class names change every session, their scraper breaks instantly.
- **Important engineering choices:**
  - **Seeded (deterministic):** Same session seed always produces the exact same renamed HTML — so CDNs can still cache it.
  - **CSS specificity preservation:** Rewriting `.card > .title:hover` keeps the exact same CSS priority rules so colors/layouts never break.
  - **`varyNesting` (`display: contents`):** Optionally wraps sections in invisible extra `<div>`s so even structural XPath scrapers break without changing visual layout.
  - **`devMode` sourcemap:** Lets developers map `.pw_k9f2a` back to `.product-price` when debugging.

### 8. Canvas DOM Renderer (`packages/client/src/canvas/renderer.ts`)
- **What:** Draws your text, links, images, and tables onto a single HTML5 `<canvas>` picture instead of normal HTML tags.
- **Analogy:** Sending someone a **photograph of a document** instead of a Word file. A human reads it effortlessly; a simple copy-paste scraper finds zero text in the HTML.
- **How we keep it usable for real humans:**
  - **DPR-aware:** Draws sharper pixels on Retina/high-DPI screens.
  - **WCAG `aria-live` mirror:** Lets blind users on screen readers hear the content.
  - **Selection overlay:** Transparent layer so users can still highlight and copy text.
  - **`@media print`:** Swaps back to normal HTML if someone prints the page.
  - **Touch + hover + images + tables:** Handles mobile taps, link pointer cursors, CORS images with fallback boxes, and waits for custom webfonts (`document.fonts.ready`).

### 9. Cryptographic Content Fragments (`packages/server/src/transform/fragments.ts`, `assembler.ts`)
- **What:** Cuts a page into encrypted puzzle pieces (**shards**) using AES-256-GCM. Piece #2's key depends on proof from Piece #1, Piece #3 depends on Piece #2, and so on.
- **Analogy:** A treasure hunt where Clue #2 is locked inside a box, and the key only unlocks after you prove you opened Clue #1.
- **Why we need it:** A scraper cannot download the whole page in parallel or read raw HTML source — they are forced to behave sequentially and prove interaction.
- **Smart extras:**
  - **Adaptive shard count:** Short pages get `2` pieces; long pages get up to `20` (1 per ~500 characters).
  - **Live `/__phantomwall/shard` endpoint:** Serves metadata on `GET` and checks proofs on `POST`.
  - **`sessionStorage` cache:** Navigating back doesn't re-fetch everything.
  - **WebCrypto check:** Safely detects older/non-HTTPS browsers that can't decrypt.

### 10. Hybrid SEO Mode (`packages/server/src/seo/hybrid.ts`, `dns-verify.ts`)
- **What:** Lets **real** search engines (Google, Bing, Apple, DuckDuckGo, Yandex, Baidu) read clean HTML so your Google rankings never drop — while blocking fake bots pretending to be Google.
- **Analogy:** Asking someone claiming to be a police officer to show their badge *and* calling the police station to confirm they work there.
- **How verification works:**
  1. Reverse DNS: Ask the internet *"who owns IP `66.249.66.1`?"* → `crawl.googlebot.com`.
  2. Domain check: Does it end in `.googlebot.com` or `.google.com`?
  3. Forward DNS: Ask *"what IP does `crawl.googlebot.com` point to?"* → Must match `66.249.66.1`!
  4. **24-hour cache** so we don't repeat slow DNS lookups.
  5. **ASN IP prefix check** as a secondary check.
- **Extras:** `routeModes` (e.g., `/blog/*` = `hybrid`, `/dashboard/*` = `canvas`), `generateRobotsTxt()` (allows Google, tells AI crawlers to stay out), and `onSearchBotVerified` audit callback.

---

## Phase 3 — Content Intelligence (Watermarking & Poisoning)

### 11. Content DNA Watermarking (`packages/watermark/`)
- **What:** Hides an invisible session ID inside text using **3 independent channels**:
  1. **Zero-width Unicode:** Invisible characters between letters that browsers don't draw.
  2. **Synonym swaps:** Choosing `"fast"` vs `"quick"` or `"important"` vs `"vital"` in a pattern tied to the session.
  3. **Whitespace variants:** Mixing normal spaces with nearly identical thin/hair spaces.
- **Analogy:** Putting microscopic colored dots (like printer tracking dots) on every printed sheet. If your article shows up on a competitor's site or an AI training dump, you can decode *which exact session* leaked it.
- **Upgrades we built:**
  - **Extended 128-bit payload:** Stores `sessionId`, `timestamp`, `checksum`, optional `ipHash`, and `custom` tag.
  - **Layer selection & presets:** Turn each layer on/off independently; choose `'subtle'`, `'moderate'`, or `'aggressive'`.
  - **Content-type aware:** Never alters code inside `<code>` / `<pre>` blocks or breaks numeric tables.
  - **Forensics & CLI:** `scanCorpus()` scans whole folders/datasets, `verifyNormalizationResistance()` checks survival after Unicode cleanup, `generateReport()` prints an attribution report, and `cli.ts` runs standalone without a server.

### 12. Adversarial Content Poisoning (`packages/poison/`)
- **What:** Instead of blocking a detected scraper with a `403 Error` (which tells them to try harder), silently feed them **plausible but subtly wrong data** (`$299.99` → `$314.99`, `1,247` → `1,071`, `January 15, 2025.` → `January 19 2025.`, `quarterly` → `biweekly`).
- **Analogy:** Handing a spy fake blueprints that look completely real, so they waste months building the wrong thing.
- **Key safety & bug fixes:**
  - **Context-aware `poisonHTML()`:** NEVER touches `<title>`, `<meta>`, `<script>` (JSON-LD), `<nav>`, `<form>`, `<button>`, or `<a>` links — only visible body content.
  - **Fixed year-mutation bug:** Previously `"2025."` matched the trailing dot as a decimal, bypassed the year-safety guard, and turned `2025.` into `1910`! Fixed the regex and made dates run *before* numbers.
  - **Session consistency:** Same bot session gets the same fake values (so checking twice won't expose the trick), while different sessions get different fake values (so averaging sessions won't reveal the truth).
  - **Domain presets:** `ecommerce`, `news`, `finance`, `realestate`, `generic`.
  - **Audit trail + `/__phantomwall/verify`:** Logs SHA-256 hashes of original vs poisoned responses so your team can check whether a leaked copy was poisoned (`Bearer adminToken` protected with `timingSafeEqual` so attackers can't guess the password by measuring response speed).

---

## Phase 4 — Production Hardening (Keeping Your Server Alive at Scale)

### 13. Session Store Abstraction (`packages/server/src/store/session-store.ts`)
- **What:** A clean plug-in interface (`SessionStore`) for storing visitor sessions — works with RAM (`InMemorySessionStore`) or Redis (`RedisSessionStore`).
- **Protections built in:**
  - **LRU eviction:** When memory hits `maxSize` (default `10,000`), automatically deletes the *least-recently-used* session.
  - **Inactive + Absolute TTL:** Sessions expire after 30 min idle *or* 24 hours total (whichever comes first).
  - **Max sessions per IP (`50`):** Stops an attacker from creating 100,000 fake sessions to crash your RAM.
  - **Automatic Redis failover:** If Redis goes down, silently logs a warning and keeps working in memory instead of crashing your website.

### 14. Observability (`packages/server/src/observability/telemetry.ts`)
- **Structured Logger:** Outputs clean JSON lines (timestamp, level, action, score, latency) so tools like Datadog, Splunk, or ELK can search and graph them.
- **Prometheus Metrics (`GET /__phantomwall/metrics`):** Standard counter/histogram text format so monitoring dashboards can alert you if bots spike or latency rises. (Opt-in via `enableMetricsEndpoint: true`.)
- **Health Check (`GET /__phantomwall/health`):** Quick status endpoint for Kubernetes / load balancers (`{ status: 'ok' | 'degraded', uptime, activeSessions, circuitBreakerOpen, version }`).
- **Event Bus (`middleware.on('threat', ...)`):** Lets your app react in real time (e.g., send a Slack alert on `block` or `circuit_open`). Errors inside your listener never crash requests.

### 15. Circuit Breaker, Timeout & Fail-Open (`packages/server/src/resilience/circuit-breaker.ts`)
- **Analogy:** The electrical breaker box in your house. If a wire malfunctions, the breaker flips *off* to prevent a fire.
- **Why Phantomwall "fails open":** For a bot blocker, blocking your own real paying customers because of a bug is **worse** than letting traffic through briefly.
  - **Circuit breaker:** If ≥5% of requests throw detection errors in a 60s window, it temporarily bypasses detection for 30s, then automatically retries.
  - **Detection timeout (`10ms`):** If detection ever takes too long, it lets the request through immediately (`X-Phantomwall-Bypass: detection_timeout`) and cleans up its timer (`clearTimeout`) so memory never leaks.
  - **Startup validation:** Checks your config on boot (no negative limits, ordered thresholds `challenge <= degrade <= poison <= block`) so mistakes fail loudly immediately instead of silently in production.
  - **WebSocket & file upload passthrough:** Automatically skips Phantomwall on `Upgrade: websocket` and `multipart/form-data` so live chats and file uploads never break.

---

## Phase 5 — Client Script (Running Quietly Inside the Visitor's Browser)

### 16. Throttling & Battery-Aware Telemetry (`packages/client/src/telemetry/collector.ts`)
- **What:** Limits how often the browser script records events (mouse max **20/sec**, scroll max **10/sec**), never records typed letters or passwords, and slows down/pauses on low phone battery (`<20%` half speed, `<10%` paused while discharging).
- **Analogy:** Taking 10 photos per second instead of 1,000 saves your phone battery and gives the security analyst plenty of evidence.

### 17. Progressive PoI & Replay Protection (`packages/client/src/poi/solver.ts`)
- **What:** Challenges come in 3 invisible levels (`passive`, `light`, `active`) with an expiration timer and a "used tickets" list (`usedChallengeIds`) so a bot can't reuse yesterday's winning answer.
- **Analogy:** A movie ticket gets punched once — trying to walk back in with the same old ticket gets rejected immediately.

### 18. Exponential Backoff & `AbortController` (`packages/client/src/fragments/assembler.ts`)
- **Exponential backoff:** If a network fetch fails, wait `100ms`, then `400ms`, then `1600ms` before giving up — avoids hammering a struggling server.
- **`AbortController`:** If the user clicks away to another page while downloading encrypted shards, cancel the unfinished downloads cleanly instead of wasting bandwidth.

### 19. Code Splitting & `requestIdleCallback` (`packages/client/src/lite.ts`, `index.ts`)
- **Code splitting:** Instead of forcing every visitor to download the heavy `CanvasRenderer` + `FragmentAssembler` (`16.79 KB`), sites that only need telemetry & PoI can load **`@phantomwall/client/lite` (`4.29 KB` min / `1.83 KB` gz)**.
- **`requestIdleCallback`:** Tells the browser *"wait until the page is done drawing for the user, then start Phantomwall quietly in the background."* Zero slowdown for real visitors.
- **CSP-compatible:** No `eval()`, no inline `<script>` tricks — passes strict website security policies.

### 20. Distributed Lock, Signed PoI Challenges & Web Workers
- **Distributed lock (`withDistributedLock`):** If 2 servers update the same visitor session in Redis at the exact same millisecond, one could overwrite the other. `SET NX PX` acts like a bathroom door lock: only one server enters at a time, and the lock auto-unlocks if a server crashes.
- **HMAC-signed challenge & proof cookie (`challenge.ts`):** The server signs every challenge with a secret key so a bot can't invent its own easy challenge. Once a real human passes, they get a 15-minute `HttpOnly` wristband cookie (`__phantomwall_poi`) so they aren't checked again on every click.
- **Web Worker (`EntropyWorkerBridge`):** Moves math (entropy calculation) onto a separate background thread so scrolling and clicking stay silky smooth on the main thread. If a browser blocks workers, it automatically falls back to normal mode.

---

## Phase 6 — Admin & Analytics (`@phantomwall/admin`)

### 21. GDPR IP Hashing & Erasure (`packages/admin/src/analytics/engine.ts`)
- **What:** Instead of saving a visitor's real IP address (`203.0.113.10`), Phantomwall turns it into a one-way scrambled ID (`a8f3...`) using SHA-256 + a secret salt.
- **Why:** Privacy laws like GDPR treat raw IP addresses as personal data. You can still count "top blocked visitors" and delete everything tied to a person (`DELETE /gdpr/:id`) without storing their raw IP.

### 22. Webhooks, Signing & Dead-Letter Queue (`packages/admin/src/webhooks/dispatcher.ts`)
- **Webhook:** An automatic HTTP POST notification sent to Slack, Discord, PagerDuty, or your own server the instant something important happens (like a bot block or watermark hit).
- **HMAC Signature (`X-Phantomwall-Signature`):** A cryptographic seal proving the alert really came from Phantomwall and wasn't faked by an attacker.
- **Dead-Letter Queue (DLQ):** If Slack is temporarily down even after 3 retries (`1s`, `10s`, `60s`), the failed alert isn't thrown away — it's saved in a "retry later" box (`getDeadLetters()`).

### 23. Admin REST API (`packages/admin/src/api/admin-router.ts`)
- **What:** A password-protected control panel API (`/__phantomwall/admin/*`) letting dashboards list active sessions, check threat logs, edit allowlists, report false positives, export CSV/JSON analytics, view `/watermarks` & `/poison` reports, and broadcast live events to WebSocket/SSE viewers.

### 24. OpenTelemetry (`@phantomwall/otel`)
- **What:** A standard "flight recorder" format supported by Jaeger, Grafana Tempo, Datadog, and AWS X-Ray.
- **Spans:** Records a timeline for each request (`request` → `detection` → `scoring` → `transformation`) so you can see *which exact step* was slow or failed.
- **Zero-dependency bridge:** Accepts any standard OTel `Tracer` / `Meter` object so you never pay for heavy telemetry packages unless you choose to install them.

---

## Phase 7 — Multi-Language SDKs (Go, Python, Ruby)

### 25. Shared Wire Protocol & Conformance Tests (`docs/PROTOCOL_SPEC.md`, `tests/conformance/fixtures.json`)
- **Why:** If a company's API runs in **Go**, their billing runs in **Python**, and their frontend runs in **Node**, all three backends MUST agree on the exact same threat score for the exact same bot!
- **Shared fingerprint DB:** Every language loads the exact same `fingerprints.json` file instead of maintaining separate lists.
- **Conformance tests:** One JSON file (`fixtures.json`) holds tricky test cases with expected scores and actions. TypeScript, Go, Python, and Ruby ALL run those exact same tests — proving mathematically that every SDK behaves identically.
- **Why Go is awesome here:** Go compiles to one tiny, super-fast binary with built-in safe concurrency (`sync.RWMutex`), `log/slog` structured JSON logging, and `net/http` middleware — ideal for high-traffic enterprise gateways with zero external dependencies.

---

## Phase 8 — Edge & CDN Deployment (`@phantomwall/core-edge`)

### 26. What "Running at the Edge" Means
- **Traditional server:** A visitor in Tokyo sends a request all the way to your single server in Virginia (~200ms round trip).
- **Edge runtime (Cloudflare Workers, Vercel Edge, CloudFront, Deno Deploy):** Runs a tiny copy of Phantomwall inside data centers *close to the visitor* (~5ms away) and blocks bots before they ever reach your main database or origin server.
- **Why we needed `@phantomwall/core-edge`:** Edge runtimes don't have full Node.js features (`fs`, `dns`, Node `crypto`, `Buffer`). Our edge package uses only universal **Web Standards** (`crypto.subtle`, `Uint8Array`, `Request`, `Response`) — compiling to just **9.99 KB** with `<50ms` cold start.

---

## Deep Dives (Step-by-Step Examples)

Since you're learning SDK architecture and security concepts on the go, here are step-by-step walkthroughs of the trickiest ideas using small concrete examples.

---

### Deep Dive A: What Is a **Trie**? (Fast Bot Lookup)

Suppose you have 52 bot names (`GPTBot`, `Googlebot`, `Google-Extended`, `ClaudeBot`, `CCBot`, ...).

- **Slow way (normal list):** Check every single visitor's `User-Agent` against all 52 rules one by one. If you have 500 bots later, you run 500 checks per request.
- **Fast way (Trie — pronounced *"try"*):** Build a shared letter tree once at startup:

```text
(start)
 ├── C
 │   ├── CBot            → CCBot
 │   └── laudeBot        → ClaudeBot
 └── G
     ├── PTBot           → GPTBot
     └── oogle
         ├── bot         → Googlebot
         └── -Extended   → Google-Extended
```

**How a lookup works:**
- Visitor arrives with `User-Agent: Mozilla/5.0 Chrome/126`.
- First letter `M` isn't in the top branch? Stop immediately — done in **1 step**, not 52!
- Visitor arrives with `User-Agent: Google-Extended/1.0`.
- Walks `G → o → o → g → l → e → - → Extended` — matches instantly without touching `CCBot`, `ClaudeBot`, or `GPTBot`.

**File:** [trie.ts](../packages/core/src/detection/trie.ts)

---

### Deep Dive B: Reading a **JA4** Fingerprint Piece by Piece

Here is a real JA4 string from our tests:

```text
t 13 d 03 05 h2 _ 8daaf6152771 _ b0da82dd1658
│  │ │  │  │  │        │              │
│  │ │  │  │  │        │              └─ Short hash of sorted TLS extensions
│  │ │  │  │  │        └──────────────── Short hash of sorted cipher suites
│  │ │  │  │  └───────────────────────── ALPN protocol ("h2" = HTTP/2, "00" = none)
│  │ │  │  └──────────────────────────── Number of extensions (05)
│  │ │  └─────────────────────────────── Number of cipher suites (03)
│  │ └────────────────────────────────── SNI present? ("d" = domain name, "i" = IP only)
│  └──────────────────────────────────── TLS version ("13" = TLS 1.3, "12" = TLS 1.2)
└─────────────────────────────────────── Transport ("t" = TCP/HTTPS, "q" = QUIC)
```

**Why JA4 beats JA3:**
- Older **JA3** hashes cipher suites & extensions *in the exact order sent*. Modern Chrome intentionally shuffles extension order to improve privacy — which kept breaking JA3!
- **JA4** *sorts* them before hashing, ignores random fake **GREASE** values, and keeps readable metadata (`t13d...h2`) at the front so humans and firewalls can read it at a glance.

**Why sorting matters:**
- If Chrome sends `[A, C, B]` today and `[B, A, C]` tomorrow, both sort to `[A, B, C]` → **same JA4 hash**.
- If Python sends `[X, Y]`, it produces a completely different hash even when Python pretends its `User-Agent` is Chrome!

**File:** [tls-client-hello.ts](../packages/core/src/detection/tls-client-hello.ts)

---

### Deep Dive C: **AES-256-GCM Shards & Key Chaining**

Let's break down the scary acronym word by word:
- **AES:** The world-standard lock (used by banks and governments) that scrambles readable text into random-looking gibberish (`ciphertext`).
- **256:** Key length (256 bits) — basically unguessable even with every computer on Earth.
- **GCM:** Adds a built-in tamper seal (`authTag`). If a bot changes even 1 letter of the encrypted data, decryption immediately refuses to open it (`Unsupported state or unable to authenticate data` — the exact error we saw earlier when a proof didn't match!).
- **IV (Initialization Vector):** A fresh random 12-byte number used once per piece so encrypting the same sentence twice still looks totally different.
- **Shard:** One piece of the split HTML page.

**What "key chaining" means:**

```text
Session key ("abc") + "0000...0000"    ──► unlocks Shard 0 (intro paragraph)
                                                │
                                      browser proves interaction (proof_0)
                                                │
Session key ("abc") + hash(proof_0)    ──► unlocks Shard 1 (middle section)
                                                │
                                      browser proves interaction (proof_1)
                                                │
Session key ("abc") + hash(proof_1)    ──► unlocks Shard 2 (rest of page)
```

- Notice why a scraper can't cheat: you literally **cannot calculate the key** for Shard 2 until you have Shard 1's valid proof.
- **HKDF** is simply the math blender that turns `(sessionKey + shardIndex + previousProofHash)` into a clean 32-byte AES key.

**Files:** [fragments.ts](../packages/server/src/transform/fragments.ts), [protocol.ts](../packages/fragments/src/assembly/protocol.ts), [aes-gcm.ts](../packages/fragments/src/encrypt/aes-gcm.ts)

---

### Deep Dive D: The **Circuit Breaker** (3 States)

Think of 100 real customers visiting your checkout page while a bug makes Phantomwall's detector start crashing.

```text
  [CLOSED]  (Normal — every request runs through Phantomwall)
      │
      │  ≥ 5% of requests fail in the last 60 seconds
      ▼
   [OPEN]   (Emergency bypass — skip Phantomwall, serve customers normally!)
      │
      │  wait 30 seconds cooldown
      ▼
[CLOSED again / test traffic]
   • If healthy now → stays CLOSED
   • If still failing → trips OPEN again
```

**Why this matters in real engineering:**
- Without a circuit breaker, a tiny bug in a security SDK can return `500 Error` to **100% of paying users**.
- With a circuit breaker, Phantomwall notices the spike, steps out of the way (`X-Phantomwall-Bypass: circuit_breaker`), fires a `circuit_open` alert to your monitoring, and automatically checks again after 30 seconds.

**File:** [circuit-breaker.ts](../packages/server/src/resilience/circuit-breaker.ts)

---

### Deep Dive E: **SDK**, **Monorepo**, and **Adapters** (Quick Foundation)

- **SDK (Software Development Kit):** A ready-made toolbox developers install into their app so they don't have to build complex security logic from scratch.
- **Monorepo:** One Git repository holding multiple smaller packages (`core`, `server`, `client`, `watermark`, `poison`, `fragments`). Benefits: shared types, one `pnpm build`, one `pnpm test`.
- **Adapter:** A thin translator between your core code and a specific framework. `PhantomwallMiddleware` speaks a generic language (`NormalizedRequest`), and tiny adapter files (`express.ts`, `fastify.ts`, `koa.ts`, `hono.ts`, ...) translate Express/Fastify/Koa objects into that generic shape. That's why we can support 9 Node frameworks without copy-pasting the security logic 9 times!
- **Zero-dependency:** Not relying on lots of external npm packages. Smaller downloads, fewer bugs, and lower supply-chain security risk (critical for browser scripts and security SDKs).

---

## Quick Glossary

| Term | Plain-English Meaning |
|---|---|
| **Middleware** | Code that sits *between* an incoming HTTP request and your route handler, inspecting or modifying it. |
| **TTL (Time To Live)** | How long cached data is kept before expiring automatically. |
| **LRU (Least Recently Used)** | Eviction rule: when full, throw away the item nobody has touched for the longest time. |
| **Hash (SHA-256 / MD5 / FNV-1a)** | A one-way mathematical fingerprint of text. Same input always gives the same fingerprint; you can't reverse it back to the original. |
| **Timing-safe compare (`timingSafeEqual`)** | Compares passwords in constant time so hackers can't guess characters by timing how fast the check fails. |
| **Fail open** | If the security tool itself breaks, allow normal traffic through instead of taking your whole website offline. |
| **p99 latency** | The speed that 99% of requests are faster than (shows worst-case tail speed, not just the average). |
| **Graceful degradation** | If one piece breaks (like Redis or TLS data), only that piece turns off — everything else keeps working. |
| **Staging (staging server)** | A private practice copy of your real production server — same setup, no real users — where you run risky or long tests (like a 24-hour soak test) before releasing to customers. |
| **Temporal Frame Splitting** | Splits canvas pixels across two fast-alternating frames (`Frame A` + `Frame B`) so your brain blends them back together while a **single screenshot** captures broken letters buried in noise. |
| **Foveated Spotlight** | Only draws the small band under your mouse/focus sharply while blurring the rest — zero flicker, defeats `fullPage: true` screenshots. |
| **ViT Patch Perturbation** | Vision models chop images into `16×16` pixel squares before reading them. Adding subtle chromatic ridges right on those grid lines confuses AI patch encoders while staying readable to human eyes. |
| **Symmetric Feasible Interval** | Choosing noise magnitude `d = min(amp, pixel, 255 - pixel)` so adding `+d` to Frame A and `-d` to Frame B never hits `0` or `255` clipping — guaranteeing `(FrameA + FrameB) / 2 === original` mathematically! |

---

## Phase 9 Plain-English Guide: Anti-Vision & Anti-Screenshot

**Why normal Canvas isn't enough against AI:**
A Vision-Language Model (like Gemini Vision or GPT-4V) can take a single screenshot of a `<canvas>` and read the text like human eyes.

**How Phantomwall fights back (3 fast, real layers):**
1. **Spotlight Reading (zero flicker, safe for everyone):** Keeps only the row near your cursor crystal-clear and blurs everything else. A bot taking one full-page screenshot gets 85% unreadable blur.
2. **Dual-Phase Temporal Frame Splitting (opt-in, WCAG-aware):** Pre-builds two offscreen images (`Frame A` and `Frame B`) once, then swaps them with a single GPU `drawImage()` call per frame. Each `2×2` pixel block flips opposite noise so **overall brightness stays constant** (no giant screen flash) and a **single screenshot** grabs half-scrambled noise.
3. **Visual Session Watermark + `16×16` ViT Ridge:** Paints a faint diagonal session ID directly into the pixels (so even a phone photo of your monitor traces back to the leaker) plus tiny ridges on AI vision patch borders.

**File:** [anti-vision.ts](../packages/client/src/anti-vision/anti-vision.ts)

---

## Updating This File
Whenever a new phase is completed (Phase 5 client optimizations, Phase 6 admin dashboard, Phase 7 Go/Python/Ruby SDKs, Phase 8 Edge), add a new plain-English section here so this doc stays the single easiest place to understand the entire codebase.

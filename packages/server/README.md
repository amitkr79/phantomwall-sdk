# @phantomwall/server

Framework-agnostic HTTP middleware for the Phantomwall. Wraps `@phantomwall/core` into drop-in middleware for Express, Fastify, Koa, or any Node.js HTTP server.

## Install

```bash
pnpm add @phantomwall/server
```

## Quick Start

### Express

```ts
import express from 'express';
import { expressAdapter } from '@phantomwall/server/express';

const app = express();
app.use(expressAdapter({ mode: 'hybrid' }));
```

### Fastify

```ts
import Fastify from 'fastify';
import { fastifyAdapter } from '@phantomwall/server/fastify';

const app = Fastify();
app.register(fastifyAdapter({ mode: 'hybrid' }));
```

### Koa

```ts
import Koa from 'koa';
import { koaAdapter } from '@phantomwall/server/koa';

const app = new Koa();
app.use(koaAdapter({ mode: 'hybrid' }));
```

### Generic Node.js

```ts
import http from 'http';
import { genericAdapter } from '@phantomwall/server/generic';

const protect = genericAdapter({ mode: 'hybrid' });

http.createServer(async (req, res) => {
  const result = await protect(req, res);
  if (result.handled) return; // blocked or challenged
  res.end('<h1>Hello</h1>');
}).listen(3000);
```

## What the Middleware Does

1. **Session management** — Sets a session cookie, tracks requests per session
2. **Threat evaluation** — Passes each request through `@phantomwall/core` detection pipeline
3. **Rate limiting** — Sliding-window hard limit enforcer (separate from core's pattern analysis)
4. **Response transformation** — Based on the decision, transforms HTML responses:
   - `allow` — Injects client script + DOM shapeshifting + watermark
   - `challenge` — Serves proof-of-interaction challenge page
   - `degrade` — Converts content to canvas-rendered or fragmented mode
   - `poison` — Replaces content with adversarial version
   - `block` — Returns 403
5. **Client script injection** — Automatically adds the `@phantomwall/client` script to HTML responses
6. **Proof endpoint** — Handles `/__phantomwall/proof` POST for receiving behavioral telemetry from the client

## Search Bot Verification

When `seo.allowVerifiedSearchBots` is enabled, the middleware verifies search engine bots (Googlebot, Bingbot, etc.) via reverse DNS lookup + forward DNS confirmation, not just User-Agent string. Verified bots receive clean HTML for indexing. Results are cached with TTL-based eviction.

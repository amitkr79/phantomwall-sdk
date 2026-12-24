# @phantomwall/server — API Reference

Framework-agnostic HTTP middleware for the Phantomwall. Wraps `@phantomwall/core` into drop-in middleware for popular Node.js frameworks.

## Quick Start

```typescript
// Express
import express from 'express';
import { createPhantomwallMiddleware } from '@phantomwall/server';

const app = express();
app.use(createPhantomwallMiddleware({ mode: 'hybrid' }));
```

```typescript
// Fastify
import Fastify from 'fastify';
import { fastifyAdapter } from '@phantomwall/server/fastify';

const app = Fastify();
app.register(fastifyAdapter({ mode: 'hybrid' }));
```

```typescript
// Koa
import Koa from 'koa';
import { koaAdapter } from '@phantomwall/server/koa';

const app = new Koa();
app.use(koaAdapter({ mode: 'hybrid' }));
```

```typescript
// Generic Node http
import http from 'http';
import { genericAdapter } from '@phantomwall/server/generic';

const protect = genericAdapter({ mode: 'hybrid' });
http.createServer(async (req, res) => {
  await protect(req, res);
  res.end('Protected content');
}).listen(3000);
```

---

## Core Middleware

### `createPhantomwallMiddleware(config?: Partial<PhantomwallConfig>): PhantomwallMiddleware`

Creates the core middleware function. This is framework-agnostic — the adapters below wrap it for specific frameworks.

The middleware:
1. Extracts or creates a session via cookies.
2. Runs the request through the `Phantomwall` core detection engine.
3. Applies rate limiting via the sliding window limiter.
4. Sets response headers (`x-phantomwall-session`, `x-phantomwall-action`).
5. Injects the `@phantomwall/client` script tag into HTML responses.
6. Transforms HTML responses based on the decision (normal, canvas-rendered, fragmented, or poisoned).
7. Handles the `/__phantomwall/proof` endpoint for receiving client interaction proofs.
8. Handles the `/__phantomwall/shard` endpoint for serving encrypted content fragments.

---

## Framework Adapters

### `expressAdapter(config?: Partial<PhantomwallConfig>): express.RequestHandler`

Express/Connect compatible middleware. Extracts IP from `req.ip`, URL from `req.originalUrl`, headers from `req.headers`.

### `fastifyAdapter(config?: Partial<PhantomwallConfig>): FastifyPluginAsync`

Fastify plugin. Registers an `onRequest` hook. Extracts IP from `request.ip`, URL from `request.url`.

### `koaAdapter(config?: Partial<PhantomwallConfig>): Koa.Middleware`

Koa middleware. Runs the core middleware before `next()`, then transforms `ctx.body` if needed.

### `genericAdapter(config?: Partial<PhantomwallConfig>): (req: IncomingMessage, res: ServerResponse) => Promise<void>`

Raw Node `http.IncomingMessage`/`http.ServerResponse` handler. For use with the built-in `http` module or any framework not covered by the other adapters.

---

## DNS Verification

### `verifySearchBot(ip: string, expectedDomain: string): Promise<boolean>`

Verifies that an IP address genuinely belongs to a search engine by performing reverse DNS lookup followed by forward DNS verification.

```typescript
import { verifySearchBot } from '@phantomwall/server';

const isReal = await verifySearchBot('66.249.66.1', 'googlebot.com');
// true if reverse DNS resolves to *.googlebot.com and forward DNS resolves back to the same IP
```

Results are cached (default TTL: 1 hour) to avoid repeated DNS lookups for the same IP.

---

## Rate Limiting

### `SlidingWindowLimiter`

Hard rate limiter with per-key (session or IP) tracking. This is not a replacement for the core's rate pattern analysis — it's the enforcement layer.

```typescript
import { SlidingWindowLimiter } from '@phantomwall/server';

const limiter = new SlidingWindowLimiter({
  windowMs: 60_000,    // 1 minute window
  maxRequests: 100,    // max 100 requests per window per key
});

const allowed = limiter.check('session-id-or-ip');
// { allowed: boolean, remaining: number, resetAt: number }
```

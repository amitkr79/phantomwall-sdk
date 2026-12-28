# @phantomwall/server

Framework-agnostic HTTP middleware for Phantomwall v0.2.0. Wraps `@phantomwall/core` into drop-in middleware for **10 Node.js frameworks**, with built-in rate limiting, HTML shapeshifting, encrypted sequential shards, SEO bot verification, RFC 9421 AI agent auth, shadow mode (`dryRun`), and per-route fail-open/fail-closed policies.

> Using **Go, Python, or Ruby** instead of Node.js? Jump to [Other Languages (Go, Python, Ruby)](#other-languages-go-python-ruby) below.

## Install

```bash
pnpm add @phantomwall/core @phantomwall/server
# or
npm install @phantomwall/core @phantomwall/server
```

## Quick Start (Node.js)

### Express

```ts
import express from 'express';
import { expressPhantomwall } from '@phantomwall/server/express';

const app = express();

app.use(
  expressPhantomwall({
    poiSecret: process.env.PHANTOMWALL_POI_SECRET!,
    config: { mode: 'hybrid' },
  }),
);

app.get('/', (req, res) => {
  res.send('<html><body><h1>Protected by Phantomwall</h1></body></html>');
});

app.listen(3000);
```

### Fastify

```ts
import Fastify from 'fastify';
import { fastifyPhantomwall } from '@phantomwall/server/fastify';

const app = Fastify();
app.register(fastifyPhantomwall({ poiSecret: process.env.PHANTOMWALL_POI_SECRET! }));
```

### Koa

```ts
import Koa from 'koa';
import { koaPhantomwall } from '@phantomwall/server/koa';

const app = new Koa();
app.use(koaPhantomwall({ poiSecret: process.env.PHANTOMWALL_POI_SECRET! }));
```

### Generic Node.js `http`

```ts
import http from 'http';
import { genericPhantomwall } from '@phantomwall/server/generic';

const protect = genericPhantomwall({ poiSecret: process.env.PHANTOMWALL_POI_SECRET! });

http.createServer(async (req, res) => {
  const handled = await protect(req, res);
  if (handled) return; // already blocked, challenged, or handled internal endpoint
  res.setHeader('Content-Type', 'text/html');
  res.end('<h1>Protected</h1>');
}).listen(3000);
```

### All 10 Supported Node.js Adapters

| Framework | Import |
| --- | --- |
| Express | `import { expressPhantomwall } from '@phantomwall/server/express'` |
| Fastify | `import { fastifyPhantomwall } from '@phantomwall/server/fastify'` |
| Koa | `import { koaPhantomwall } from '@phantomwall/server/koa'` |
| Generic `http` | `import { genericPhantomwall } from '@phantomwall/server/generic'` |
| Hono | `import { honoPhantomwall } from '@phantomwall/server'` |
| Next.js | `import { nextjsPhantomwall, withPhantomwall } from '@phantomwall/server'` |
| NestJS | `import { createPhantomwallGuard, createPhantomwallInterceptor, phantomwallNestModule } from '@phantomwall/server'` |
| H3 | `import { h3Phantomwall } from '@phantomwall/server'` |
| Nuxt | `import { nuxtPhantomwall } from '@phantomwall/server'` |
| Elysia | `import { elysiaPhantomwall } from '@phantomwall/server'` |

## Production-Ready Setup (v0.2.0)

```ts
import {
  PhantomwallMiddleware,
  RedisSessionStore,
  AgentKeyRegistry,
} from '@phantomwall/server';
import { PhantomwallOtelInstrumentation } from '@phantomwall/otel';

const agentRegistry = new AgentKeyRegistry();
const otel = new PhantomwallOtelInstrumentation({ tracer, meter });

const mw = new PhantomwallMiddleware({
  config: { mode: 'hybrid' },

  // Server-only secret for PoI HMAC signing & HKDF shard key separation
  poiSecret: process.env.PHANTOMWALL_POI_SECRET!,
  poiDifficulty: 3,            // leading-zero hex difficulty for PoI challenges
  fragmentProofDifficulty: 3,  // PoW-bound sequential shard delivery

  // Safe rollout: evaluate & emit 'shadow_decision' without blocking or mutating HTML
  dryRun: process.env.PW_DRY_RUN === 'true',

  // Fail-open globally, fail-closed (503) on sensitive routes
  failPolicy: 'open',
  routeFailPolicies: [
    { match: '/checkout/*', policy: 'closed' },
    { match: '/admin/*', policy: 'closed' },
  ],

  // Multi-server shared state (defaults to bounded in-memory LRU)
  sessionStore: new RedisSessionStore(redisClient, { prefix: 'pw:' }),

  // Secure-by-default OpSec settings
  debugHeaders: false,    // hides X-Phantomwall-* response headers in production
  trustTlsHeaders: false, // only set true behind a trusted proxy that strips client headers

  // Optional OpenTelemetry & RFC 9421 AI Agent Auth
  otel,
  agentAuth: { registry: agentRegistry },
});
```

## Allowing Verified AI Agents (RFC 9421 Web Bot Auth)

Let partner AI agents authenticate cryptographically instead of spoofing browser headers:

```ts
import { generateKeyPairSync } from 'crypto';
import { AgentKeyRegistry, signWebBotAuthRequest } from '@phantomwall/server';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const registry = new AgentKeyRegistry();

// Server: register allowed agent
registry.register({
  keyId: 'partner-agent-01',
  agentName: 'acme-research-agent',
  algorithm: 'ed25519', // also supports 'ecdsa-p256-sha256' and 'hmac-sha256'
  publicKeyPemOrSecret: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  scopes: ['read:docs'],
  maxRequestsPerMinute: 60,
  allowRoutes: ['/api/*', '/docs/*'],
});

// Client / Agent: sign outgoing request
const signed = signWebBotAuthRequest(
  { method: 'GET', url: '/api/feed', headers: { host: 'example.com' } },
  {
    keyId: 'partner-agent-01',
    algorithm: 'ed25519',
    privateKeyPemOrSecret: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    nonce: crypto.randomUUID(),
  },
);
// Send headers: { 'Signature-Input': signed.signatureInput, 'Signature': signed.signature }
```

## Built-in Endpoints

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/__phantomwall/init` | `POST` | Creates session & issues HMAC-signed PoI challenge |
| `/__phantomwall/poi/verify` | `POST` | Verifies & consumes single-use PoI challenge, sets `__phantomwall_poi` cookie |
| `/__phantomwall/proof` | `POST` | Accepts interaction proof (single or batch) |
| `/__phantomwall/telemetry` | `POST` | Accepts batched behavioral telemetry from `@phantomwall/client` |
| `/__phantomwall/shard` | `GET` / `POST` | Serves encrypted shard metadata & PoW-gated sequential AES-256-GCM shards |
| `/__phantomwall/verify` | `POST` | Bearer-protected endpoint to check if a content hash was poisoned |
| `/__phantomwall/health` | `GET` | Health & circuit-breaker status |
| `/__phantomwall/metrics` | `GET` | Prometheus metrics (opt-in via `enableMetricsEndpoint: true`) |

## Other Languages (Go, Python, Ruby)

If your backend is not Node.js, Phantomwall ships **zero-dependency standard-library SDKs** that share the exact same `fingerprints.json` database, scoring formula, and protocol spec (`docs/PROTOCOL_SPEC.md`):

### Go (`sdks/go`)

```go
package main

import (
	"fmt"
	"log"
	"net/http"

	phantomwall "github.com/phantomwall/sdk-go"
)

func main() {
	engine := phantomwall.New(phantomwall.Config{
		Mode:         "hybrid",
		EnablePoI:    true,
		AllowlistIPs: map[string]bool{"127.0.0.1": true},
	})
	defer engine.Close()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<h1>Protected by Phantomwall</h1>`)
	})

	log.Fatal(http.ListenAndServe(":8080", engine.Middleware(mux)))
}
```

See [`sdks/go/README.md`](../../sdks/go/README.md) for Gin/Echo usage, Prometheus metrics, and circuit breaker config.

### Python (`sdks/python` — FastAPI, Flask, Django)

```python
from fastapi import FastAPI
from phantomwall import Phantomwall
from phantomwall.adapters import ASGIMiddleware

app = FastAPI()
engine = Phantomwall(thresholds={"challenge_at": 40, "degrade_at": 60, "poison_at": 75, "block_at": 90})
app.add_middleware(ASGIMiddleware, engine=engine)

@app.get("/")
async def index():
    return {"message": "Protected by Phantomwall"}
```

See [`sdks/python/README.md`](../../sdks/python/README.md) for Flask (WSGI) and Django examples.

### Ruby (`sdks/ruby` — Sinatra, Rails, Rack)

```ruby
require "sinatra"
require "phantomwall"

engine = Phantomwall::Engine.new(
  thresholds: { challenge_at: 40, degrade_at: 60, poison_at: 75, block_at: 90 }
)

use Phantomwall::RackMiddleware, engine: engine

get "/" do
  "<h1>Protected by Phantomwall</h1>"
end
```

See [`sdks/ruby/README.md`](../../sdks/ruby/README.md) for Rails and Rack examples.

## Documentation & Links

- Full repo README: https://github.com/amitkr79/phantomwall-sdk#readme
- Security Policy & Threat Model: [`SECURITY.md`](../../SECURITY.md)
- Live 8-Stage Challenge Arena: https://phantomwall-sdk.vercel.app/challenge

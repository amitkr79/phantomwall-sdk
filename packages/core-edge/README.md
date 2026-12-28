# @phantomwall/core-edge

Zero-Node-dependency Phantomwall detection engine built strictly on Web Standards APIs (`crypto.subtle`, `Uint8Array`, `TextEncoder`, `Request`, `Response`). Runs on **Cloudflare Workers**, **Vercel Edge Functions**, **AWS CloudFront Functions**, and **Deno Deploy**.

## Install

```bash
pnpm add @phantomwall/core-edge
# or
npm install @phantomwall/core-edge
```

## Quick Start

### Cloudflare Workers

```ts
import { createCloudflareWorkerHandler } from '@phantomwall/core-edge';

const handler = createCloudflareWorkerHandler({
  thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
  enablePoI: true,
});

export default {
  fetch: handler,
};
```

### Vercel Edge Functions

```ts
import { createVercelEdgeMiddleware } from '@phantomwall/core-edge';

export const middleware = createVercelEdgeMiddleware({
  enablePoI: true,
});
```

### Deno Deploy

```ts
import { createDenoHandler } from '@phantomwall/core-edge';

const handler = createDenoHandler({
  enablePoI: true,
});

Deno.serve(handler);
```

### AWS CloudFront Functions

```ts
import { createCloudFrontHandler } from '@phantomwall/core-edge';

export const handler = createCloudFrontHandler({
  enablePoI: true,
});
```

### Direct Usage (`EdgePhantomwall`)

```ts
import { EdgePhantomwall } from '@phantomwall/core-edge';

const pw = new EdgePhantomwall({
  enablePoison: false,
  enablePoI: true,
});

const assessment = await pw.evaluateRequest(request);
// assessment.score  -> 0..100
// assessment.action -> 'allow' | 'monitor' | 'challenge' | 'degrade' | 'poison' | 'block'
// assessment.level  -> 'none' | 'low' | 'medium' | 'high' | 'critical'
```

## Shared Edge Session Store

Pass any KV store that implements `get(key)` and `put(key, value, ttlSeconds?)` (Cloudflare Workers KV, Durable Objects, Upstash, DynamoDB Global Tables):

```ts
const pw = new EdgePhantomwall({
  sessionStore: {
    async get(key) {
      return await env.PW_KV.get(key);
    },
    async put(key, value, ttlSeconds) {
      await env.PW_KV.put(key, value, { expirationTtl: ttlSeconds });
    },
  },
});
```

## WebCrypto HMAC Helpers

```ts
import { signEdgeHmac, verifyEdgeHmac } from '@phantomwall/core-edge';

const sig = await signEdgeHmac(secret, payload);
const ok = await verifyEdgeHmac(secret, payload, sig); // constant-time comparison
```

## Links

- Full repo README: https://github.com/amitkr79/phantomwall-sdk#readme
- Live Docs: https://phantomwall-sdk.vercel.app/docs/edge

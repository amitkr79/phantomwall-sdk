# @phantomwall/admin

Zero-dependency Admin REST API, analytics engine, GDPR controls, and signed webhook dispatcher for Phantomwall.

## Install

```bash
pnpm add @phantomwall/admin
# or
npm install @phantomwall/admin
```

## Quick Start

### 1. Analytics Engine (`AnalyticsEngine`)

Tracks threat events, false-positive reports, watermark leak hits, and poisoning metrics with GDPR-friendly IP hashing enabled by default (`storeRawIPs: false`).

```ts
import { AnalyticsEngine } from '@phantomwall/admin';

const analytics = new AnalyticsEngine({
  retentionMs: 30 * 24 * 60 * 60 * 1000, // 30 days
  storeRawIPs: false,                    // hash IPs by default (GDPR safe)
  ipSalt: process.env.PW_IP_SALT!,
});
```

### 2. Admin REST API (`AdminRouter`)

Framework-agnostic REST controller protected by `Bearer <apiKey>` or `X-API-Key` using constant-time comparison.

```ts
import { AdminRouter, AnalyticsEngine } from '@phantomwall/admin';

const analytics = new AnalyticsEngine();
const admin = new AdminRouter({
  apiKey: process.env.PHANTOMWALL_ADMIN_KEY!,
  analytics,
  basePath: '/__phantomwall/admin',
  getSessions: () => [],
  getSession: (id) => undefined,
});

// Inside your HTTP handler:
const res = admin.handle({
  method: req.method ?? 'GET',
  url: req.url ?? '/',
  headers: req.headers,
  body: parsedBody,
});

if (res) {
  nodeRes.writeHead(res.statusCode, res.headers);
  nodeRes.end(res.body);
}
```

#### Endpoints

| Endpoint | Method | Description |
| --- | --- | --- |
| `/__phantomwall/admin/sessions` | `GET` | List active sessions |
| `/__phantomwall/admin/sessions/:id` | `GET` | Inspect a specific session |
| `/__phantomwall/admin/threats` | `GET` | Paginated threat log (`?page=1&limit=25&action=block`) |
| `/__phantomwall/admin/config` | `GET` / `PUT` | Read or update config & allowlist |
| `/__phantomwall/admin/allowlist` | `POST` | Add IP / CIDR / UA / ASN allowlist entry |
| `/__phantomwall/admin/allowlist/:id` | `DELETE` | Remove allowlist entry |
| `/__phantomwall/admin/false-positive` | `POST` | Record a false-positive report |
| `/__phantomwall/admin/analytics` | `GET` | Export analytics (`?format=json` or `?format=csv`) |
| `/__phantomwall/admin/watermarks` | `GET` | List detected watermark leak hits |
| `/__phantomwall/admin/poison` | `GET` | Read poisoning metrics |
| `/__phantomwall/admin/gdpr/:id` | `DELETE` | Delete all stored data for a subject ID |

### 3. Signed Webhooks (`WebhookDispatcher`)

Dispatches real-time alerts to custom HTTP endpoints, Slack, Discord, or PagerDuty with HMAC-SHA256 signatures, automatic retries, and a dead-letter queue.

```ts
import {
  WebhookDispatcher,
  signWebhookPayload,
  verifyWebhookSignature,
} from '@phantomwall/admin';

const webhooks = new WebhookDispatcher({
  retryDelaysMs: [1000, 10_000, 60_000],
});

// Verify incoming webhook signature on the receiving server:
const isValid = verifyWebhookSignature(secret, rawBody, req.headers['x-phantomwall-signature']);
```

## Links

- Full repo README: https://github.com/amitkr79/phantomwall-sdk#readme
- Live Docs: https://phantomwall-sdk.vercel.app/docs/operations

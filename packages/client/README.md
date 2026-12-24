# @phantomwall/client

Browser-side protection script for the Phantomwall. Collects behavioral telemetry, solves proof-of-interaction challenges, assembles encrypted content fragments, and renders protected content to canvas. Target bundle size: ~8KB minified.

## Install

```bash
pnpm add @phantomwall/client
```

## Usage

### Auto-initialization (recommended)

Add the script tag — it auto-initializes on `DOMContentLoaded`:

```html
<script src="/__phantomwall/client.js" data-phantomwall='{"endpoint":"/__phantomwall"}'></script>
```

Or configure via global:

```html
<script>
  window.__PHANTOMWALL_CONFIG__ = { endpoint: '/__phantomwall', mode: 'hybrid' };
</script>
<script src="/__phantomwall/client.js"></script>
```

### Manual initialization

```ts
import { PhantomwallClient } from '@phantomwall/client';

const client = new PhantomwallClient({
  endpoint: '/__phantomwall',
  mode: 'hybrid',
});
```

## Components

### BehaviorCollector

Captures mouse movement, scroll events, focus/blur, viewport resize, and keypress timing. Samples are rate-limited and hashed for privacy (no key values recorded). Produces `InteractionProof[]` sent to the server via `navigator.sendBeacon`.

### PoiSolver

Solves proof-of-interaction challenges issued by the server. Validates challenge expiry, summarizes collected interaction data (distance, entropy), and computes a SHA-256 digest via WebCrypto. No CAPTCHAs — completely invisible to real users.

### FragmentAssembler

When content mode is `fragmented`, fetches encrypted shards from the server and decrypts them in sequence using AES-GCM via WebCrypto. Each shard's decryption key is derived from the session key plus a hash of the user's interaction with the previous shard.

### CanvasRenderer

Renders HTML content to an HTML5 Canvas element. Text is readable and clickable but does not exist in the DOM — bots that parse `document.body` get nothing. Handles DPR scaling, word wrapping, and coordinate-mapped click events for links.

### ShapeshifterMapper

Translates shapeshifted CSS class and attribute names back to their semantic meaning using the session-specific seed provided by the server. Uses FNV-1a hashing for fast bidirectional mapping.

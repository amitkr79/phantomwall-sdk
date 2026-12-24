# @phantomwall/client — API Reference

Browser-side script for the Phantomwall. Collects behavioral telemetry, solves proof-of-interaction challenges, assembles encrypted content fragments, and renders content to canvas. Target bundle size: ~8KB minified.

## Auto-Initialization

The client auto-initializes on `DOMContentLoaded`. It reads configuration from either:

- A `data-phantomwall` attribute on its own `<script>` tag (JSON string).
- `window.__PHANTOMWALL_CONFIG__` global object.

```html
<!-- Option 1: data attribute -->
<script src="/@phantomwall/client.js" data-phantomwall='{"sessionId":"abc123","mode":"hybrid"}'></script>

<!-- Option 2: global config -->
<script>
  window.__PHANTOMWALL_CONFIG__ = { sessionId: 'abc123', mode: 'hybrid' };
</script>
<script src="/@phantomwall/client.js"></script>
```

The server middleware injects this script tag automatically — you typically don't add it manually.

---

## PhantomwallClient

The main orchestrator class. Created automatically on page load.

### `solveChallenge(challenge: object): Promise<string>`

Solves a proof-of-interaction challenge issued by the server. Uses collected behavioral data to construct a cryptographic proof.

### `renderProtected(container: HTMLElement): void`

Switches the given container to protected rendering mode (canvas or fragment assembly, depending on configuration).

---

## BehaviorCollector

Collects human interaction signals from the browser.

### Events Collected

| Event Type | Data Captured | Sampling Rate |
|-----------|--------------|---------------|
| `mousemove` | `{ x, y }` coordinates | Throttled to ~60ms intervals |
| `scroll` | `{ y }` scroll position | Throttled to ~100ms intervals |
| `focus` / `blur` | Timestamp of focus change | Every event |
| `resize` | `{ width, height }` | Debounced to 200ms |
| `keydown` | Timing only (no key values) | Every event |

Privacy: No key values, form data, or personally identifiable information is collected. Only timing and coordinate data.

### Methods

#### `start(): void`
Begins listening for interaction events.

#### `stop(): void`
Removes all event listeners.

#### `getProofs(): InteractionProof[]`
Returns all collected interaction proofs since the last flush.

#### `flush(): InteractionProof[]`
Returns collected proofs and clears the internal buffer.

---

## PoiSolver

Solves proof-of-interaction challenges. The server sends a challenge; the solver constructs a proof from collected behavioral data.

### How It Works

1. Server issues a challenge containing: challenge ID, required proof types (e.g., must have scroll + mouse data), and an expiry timestamp.
2. The solver validates the challenge hasn't expired.
3. It summarizes the collected interaction data: total mouse distance, scroll entropy, timing patterns.
4. It computes a SHA-256 digest via WebCrypto: `hash(challengeId + interactionSummary + sessionKey)`.
5. The proof is sent to the server for verification.

The proof demonstrates that real human interaction occurred — not just that JavaScript executed.

---

## FragmentAssembler

Fetches and decrypts content shards from the server.

### How It Works

1. Server returns a shard manifest: number of shards, first shard's encrypted payload.
2. Client decrypts shard 0 using the session key (AES-GCM via WebCrypto).
3. For each subsequent shard, the client must prove interaction with the previous shard's content.
4. Each shard's decryption key is derived from: `sessionKey + shardIndex + hash(previousInteractionProof)`.
5. After all shards are decrypted, the assembler concatenates them into the full content.

This prevents bulk scraping — shards must be fetched and interacted with sequentially.

---

## CanvasRenderer

Renders HTML content to an HTML5 Canvas element, making content visible to humans but invisible to DOM scrapers.

### Features

- Parses HTML into virtual elements (headings, paragraphs, links, images).
- Word-wraps text to fit the canvas width.
- Handles DPR (device pixel ratio) scaling for sharp rendering on high-DPI displays.
- Maps click coordinates to virtual elements — links remain clickable.
- Supports text selection via a hidden overlay (accessibility).

### Limitations

- Screen readers cannot access canvas-rendered content. Use `hybrid` mode and serve semantic HTML to assistive technology user-agents.
- Text search (Ctrl+F) does not work on canvas content.

---

## ShapeshifterMapper

Translates shapeshifted CSS class names between semantic and randomized forms.

### How It Works

The server generates random class names and attribute names using a session-specific seed. The CSS references these random names. The mapper on the client side uses the same seed to reconstruct the mapping, so the browser can correctly apply styles.

```
Server: .price → .x7f2k9  (seed-based FNV-1a hash)
CSS:    .x7f2k9 { color: red }
Client: knows .x7f2k9 = .price via same seed
```

Scrapers that target `.price` get nothing. The random names change every session.

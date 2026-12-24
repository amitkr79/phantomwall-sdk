# @phantomwall/watermark

Content DNA watermarking engine. Embeds invisible, session-specific watermarks into text content using three independent layers. If your content appears in an AI training dataset or a competitor's site, you can prove ownership and trace the leak to a specific session.

## Install

```bash
pnpm add @phantomwall/watermark
```

## Usage

```ts
import { WatermarkEngine } from '@phantomwall/watermark';

const engine = new WatermarkEngine();

// Encode a watermark tied to a session
const marked = engine.encode(
  'The product costs $299 and ships in 3-5 business days.',
  'session-seed-abc123'
);
// Output looks identical to a human reader but carries embedded data

// Later: extract the watermark from scraped content
const result = engine.decode(marked);
// result.sessionSeed → 'session-seed-abc123'
// result.confidence  → 0.0–1.0
```

## Three Watermark Layers

1. **Zero-width Unicode Steganography** — Inserts invisible zero-width characters (ZWJ, ZWNJ, ZWS, ZWSP) between words. Each character encodes bits of the session ID. Invisible in browsers and most text editors.

2. **Synonym Substitution** — Replaces common words with specific synonyms chosen deterministically from the session seed. "big" → "large" or "huge" based on the bits being encoded. Survives zero-width character stripping.

3. **Whitespace Variation** — Alternates between regular spaces, thin spaces, and hair spaces. Encodes additional bits. Survives synonym normalization.

Each layer is independently decodable. All three together provide high-confidence attribution even if one or two layers are stripped.

## Limitations

- Works on **text content** only, not images or binary data
- Survives copy-paste and casual reformatting
- Does **not** survive complete paraphrasing or machine translation
- Synonym dictionary covers common English; extend via `WatermarkEngine.addSynonyms()` for domain-specific terms

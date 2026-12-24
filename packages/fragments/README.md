# @phantomwall/fragments

Cryptographic content sharding engine. Splits HTML content into encrypted shards that can only be decrypted in sequence, with each shard's key depending on proof of human interaction with the previous shard. Makes bulk scraping economically infeasible.

## Install

```bash
pnpm add @phantomwall/fragments
```

## Usage

### Server-side: Fragment content

```ts
import { FragmentEngine } from '@phantomwall/fragments';

const engine = new FragmentEngine();

const manifest = engine.fragment(
  '<div><p>Paragraph 1</p><p>Paragraph 2</p><p>Paragraph 3</p></div>',
  sessionKey,
  3 // number of shards
);

// manifest.shards → encrypted shard array
// manifest.totalShards → 3
```

### Server-side: Verify proof before delivering next shard

```ts
const isValid = engine.verifyProof(
  clientProof,
  shardIndex,
  sessionKey,
  previousShard.contentHash
);

if (isValid) {
  // Deliver next shard
}
```

## How It Works

```
HTML Content
    ↓
Split at block boundaries (<p>, <div>, <section>, etc.)
    ↓
Shard 0: encrypt(chunk_0, key = HKDF(sessionKey, 0, "genesis"))
Shard 1: encrypt(chunk_1, key = HKDF(sessionKey, 1, proof_hash_0))
Shard 2: encrypt(chunk_2, key = HKDF(sessionKey, 2, proof_hash_1))
    ...
```

Each shard's encryption key is derived from:
1. The session key (unique per visitor)
2. The shard index
3. A hash of the interaction proof for the previous shard

This creates a **proof chain** — the client must demonstrate real interaction with shard N before it can decrypt shard N+1. A bot would need to simulate human behavior for every shard of every page, making scraping at scale prohibitively expensive.

## Delivery Protocol

1. Client requests shard 0 (no proof needed for the first shard)
2. Server delivers encrypted shard 0 + a challenge
3. Client decrypts shard 0, renders it, collects interaction proof
4. Client sends proof to server, requests shard 1
5. Server verifies proof, derives key for shard 1, delivers it
6. Repeat until all shards are delivered

## Encryption

Uses AES-256-GCM (authenticated encryption) via Node.js `crypto` module. Key derivation uses HKDF with the session key as input keying material. Each shard has a unique IV and authentication tag.

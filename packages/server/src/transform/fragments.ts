import { createCipheriv, createHash, hkdfSync, randomBytes } from 'crypto';

export interface ServerEncryptedPayload {
  iv: string;
  ciphertext: string;
  authTag: string;
}

export interface ServerShard {
  index: number;
  total: number;
  encrypted: ServerEncryptedPayload;
  proofRequired: boolean;
  proofChallenge: string;
}

export interface ShardMetadata {
  sessionId: string;
  totalShards: number;
  shardSizes: number[];
  firstChallenge: string;
  requireProofsAfter: number;
  proofDifficulty: number;
  createdAt: number;
}

export interface FragmentSessionState {
  sessionId: string;
  sessionKey: string;
  shards: ServerShard[];
  deliveredUpTo: number;
  proofHashes: string[];
  createdAt: number;
  lastDeliveredAt: number;
}

export interface DeliverShardResponse {
  shard: ServerShard | null;
  error?: string;
  nextChallenge?: string;
  remainingShards: number;
}

const INITIAL_PROOF_HASH = '0'.repeat(64);
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 10_000;

/**
 * Adaptive shard count: ~1 shard per 500 characters, bounded to [2, 20].
 */
export function calculateAdaptiveShardCount(contentLength: number, min = 2, max = 20): number {
  if (contentLength <= 0) return min;
  return Math.min(max, Math.max(min, Math.ceil(contentLength / 500)));
}

function deriveShardKey(sessionKey: string, shardIndex: number, previousProofHash: string): Buffer {
  const info = `phantomwall:shard:${shardIndex}:${previousProofHash}`;
  const derived = hkdfSync('sha256', Buffer.from(sessionKey, 'utf8'), Buffer.alloc(32), Buffer.from(info, 'utf8'), 32);
  return Buffer.from(derived);
}

function encryptChunk(plaintext: string, key: Buffer): ServerEncryptedPayload {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

function splitHtmlIntoChunks(html: string, count: number): string[] {
  if (count <= 1 || html.length < 2) return [html];
  const chunkSize = Math.ceil(html.length / count);
  const chunks: string[] = [];
  for (let i = 0; i < html.length; i += chunkSize) {
    chunks.push(html.slice(i, i + chunkSize));
  }
  return chunks;
}

function verifyProof(challenge: string, proof: string, difficulty: number): boolean {
  if (difficulty <= 0) {
    const expectedPrefix = createHash('sha256')
      .update(`ack:${challenge}`)
      .digest('hex')
      .slice(0, 8);
    return proof.startsWith(expectedPrefix);
  }

  const targetPrefix = '0'.repeat(difficulty);
  if (proof.includes(':')) {
    const sepIdx = proof.indexOf(':');
    const claimedDigest = proof.slice(0, sepIdx);
    const nonce = proof.slice(sepIdx + 1);
    if (!nonce) return false;
    const computed = createHash('sha256')
      .update(`ack:${challenge}:${nonce}`)
      .digest('hex');
    return claimedDigest === computed && computed.startsWith(targetPrefix);
  }

  if (!proof) return false;
  const computed = createHash('sha256')
    .update(`ack:${challenge}:${proof}`)
    .digest('hex');
  return computed.startsWith(targetPrefix);
}

/**
 * Helper for clients and tests to solve a PoW-bound sequential shard proof.
 */
export function solveShardProof(challenge: string, difficulty: number): string {
  if (difficulty <= 0) {
    return createHash('sha256').update(`ack:${challenge}`).digest('hex');
  }
  const targetPrefix = '0'.repeat(difficulty);
  for (let nonce = 0; nonce < 5_000_000; nonce++) {
    const digest = createHash('sha256')
      .update(`ack:${challenge}:${nonce}`)
      .digest('hex');
    if (digest.startsWith(targetPrefix)) {
      return `${digest}:${nonce}`;
    }
  }
  throw new Error(`Unable to solve shard proof at difficulty ${difficulty}`);
}

/**
 * Manages adaptive HTML sharding and sequential proof-chain delivery per session.
 */
export class FragmentDeliveryManager {
  private readonly sessions = new Map<string, FragmentSessionState>();
  private readonly ttlMs: number;
  private readonly requireProofsAfter: number;
  private readonly proofDifficulty: number;
  private readonly minShardIntervalMs: number;

  constructor(
    options: {
      ttlMs?: number;
      requireProofsAfter?: number;
      proofDifficulty?: number;
      minShardIntervalMs?: number;
    } = {},
  ) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.requireProofsAfter = options.requireProofsAfter ?? 1;
    this.proofDifficulty = options.proofDifficulty ?? 3;
    this.minShardIntervalMs = options.minShardIntervalMs ?? 0;
  }

  prepare(sessionId: string, sessionKey: string, html: string, shardCount?: number): ShardMetadata {
    this.pruneExpired();

    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }

    const count = shardCount ?? calculateAdaptiveShardCount(html.length);
    const chunks = splitHtmlIntoChunks(html, count);
    const shards: ServerShard[] = [];
    let prevProofHash = INITIAL_PROOF_HASH;

    for (let i = 0; i < chunks.length; i++) {
      const proofRequired = i >= this.requireProofsAfter;
      const key = deriveShardKey(sessionKey, i, prevProofHash);
      const encrypted = encryptChunk(chunks[i]!, key);
      const proofChallenge = createHash('sha256')
        .update(`challenge:${sessionKey}:${i}:${prevProofHash}`)
        .digest('hex');

      shards.push({
        index: i,
        total: chunks.length,
        encrypted,
        proofRequired,
        proofChallenge,
      });

      prevProofHash = createHash('sha256')
        .update(`proof:${proofChallenge}:${i}`)
        .digest('hex');
    }

    const createdAt = Date.now();
    this.sessions.set(sessionId, {
      sessionId,
      sessionKey,
      shards,
      deliveredUpTo: -1,
      proofHashes: [INITIAL_PROOF_HASH],
      createdAt,
      lastDeliveredAt: 0,
    });

    return {
      sessionId,
      totalShards: shards.length,
      shardSizes: chunks.map(c => c.length),
      firstChallenge: shards[0]?.proofChallenge ?? '',
      requireProofsAfter: this.requireProofsAfter,
      proofDifficulty: this.proofDifficulty,
      createdAt,
    };
  }

  getMetadata(sessionId: string): ShardMetadata | null {
    const state = this.sessions.get(sessionId);
    if (!state) return null;
    if (Date.now() - state.createdAt > this.ttlMs) {
      this.sessions.delete(sessionId);
      return null;
    }
    return {
      sessionId: state.sessionId,
      totalShards: state.shards.length,
      shardSizes: state.shards.map(s => s.encrypted.ciphertext.length),
      firstChallenge: state.shards[0]?.proofChallenge ?? '',
      requireProofsAfter: this.requireProofsAfter,
      proofDifficulty: this.proofDifficulty,
      createdAt: state.createdAt,
    };
  }

  deliver(sessionId: string, shardIndex: number, interactionProof?: string): DeliverShardResponse {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return { shard: null, error: 'fragment_session_not_found', remainingShards: 0 };
    }

    if (Date.now() - state.createdAt > this.ttlMs) {
      this.sessions.delete(sessionId);
      return { shard: null, error: 'fragment_session_expired', remainingShards: 0 };
    }

    const nextIndex = state.deliveredUpTo + 1;
    if (nextIndex >= state.shards.length) {
      return { shard: null, error: 'all_shards_delivered', remainingShards: 0 };
    }

    if (shardIndex !== nextIndex) {
      return {
        shard: null,
        error: `expected_shard_${nextIndex}_got_${shardIndex}`,
        nextChallenge: state.shards[nextIndex]?.proofChallenge,
        remainingShards: state.shards.length - nextIndex,
      };
    }

    const shard = state.shards[nextIndex]!;
    if (this.minShardIntervalMs > 0 && state.lastDeliveredAt > 0) {
      if (Date.now() - state.lastDeliveredAt < this.minShardIntervalMs) {
        return {
          shard: null,
          error: 'shard_rate_limited',
          nextChallenge: shard.proofChallenge,
          remainingShards: state.shards.length - nextIndex,
        };
      }
    }

    if (shard.proofRequired) {
      if (!interactionProof) {
        return {
          shard: null,
          error: 'interaction_proof_required',
          nextChallenge: shard.proofChallenge,
          remainingShards: state.shards.length - nextIndex,
        };
      }
      if (!verifyProof(shard.proofChallenge, interactionProof, this.proofDifficulty)) {
        return {
          shard: null,
          error: 'invalid_interaction_proof',
          nextChallenge: shard.proofChallenge,
          remainingShards: state.shards.length - nextIndex,
        };
      }
    }

    const proofHash = createHash('sha256')
      .update(`proof:${shard.proofChallenge}:${nextIndex}`)
      .digest('hex');
    state.proofHashes.push(proofHash);
    state.deliveredUpTo = nextIndex;
    state.lastDeliveredAt = Date.now();

    const nextShard = state.shards[nextIndex + 1];
    return {
      shard,
      nextChallenge: nextShard?.proofRequired ? nextShard.proofChallenge : undefined,
      remainingShards: state.shards.length - nextIndex - 1,
    };
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, state] of this.sessions) {
      if (now - state.createdAt > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
  }
}

/**
 * Generates a lightweight HTML shell that carries fragment metadata and a
 * graceful fallback warning when SubtleCrypto is unavailable.
 */
export function buildFragmentShellHtml(meta: ShardMetadata, clientScriptUrl: string): string {
  const safeMeta = JSON.stringify(meta).replace(/</g, '\\u003c');
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<script src="${clientScriptUrl}" data-session="${meta.sessionId}" defer></script>`,
    '</head>',
    `<body data-phantomwall-mode="fragmented" data-phantomwall-shards="${meta.totalShards}">`,
    `<script id="__phantomwall_fragment_meta" type="application/json">${safeMeta}</script>`,
    '<div id="__phantomwall_root" data-phantomwall-root="fragmented"></div>',
    '<noscript><p>Please enable JavaScript to view this protected content.</p></noscript>',
    '</body></html>',
  ].join('');
}

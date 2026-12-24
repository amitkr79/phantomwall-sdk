import { createHash } from 'crypto';
import { encrypt, deriveShardKey, type EncryptedPayload } from '../encrypt/aes-gcm';

export interface Shard {
  index: number;
  total: number;
  encrypted: EncryptedPayload;
  proofRequired: boolean;
  proofChallenge: string;
}

export interface SplitOptions {
  shardCount: number;
  sessionKey: string;
  requireProofsAfter: number; // start requiring proofs after this shard index
}

const INITIAL_PROOF_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export function splitContent(html: string, options: SplitOptions): Shard[] {
  const { shardCount, sessionKey, requireProofsAfter } = options;
  const chunks = splitIntoChunks(html, shardCount);
  const shards: Shard[] = [];

  let previousProofHash = INITIAL_PROOF_HASH;

  for (let i = 0; i < chunks.length; i++) {
    const proofRequired = i >= requireProofsAfter;
    const key = deriveShardKey(sessionKey, i, previousProofHash);

    const encrypted = encrypt(chunks[i]!, key);

    const proofChallenge = createHash('sha256')
      .update(`challenge:${sessionKey}:${i}:${previousProofHash}`)
      .digest('hex');

    shards.push({
      index: i,
      total: chunks.length,
      encrypted,
      proofRequired,
      proofChallenge,
    });

    // Next shard's key depends on this shard's proof
    previousProofHash = createHash('sha256')
      .update(`proof:${proofChallenge}:${i}`)
      .digest('hex');
  }

  return shards;
}

function splitIntoChunks(html: string, count: number): string[] {
  // Split at block-level boundaries to keep HTML valid per shard
  const blockTags = /<\/?(?:div|p|section|article|header|footer|main|aside|nav|ul|ol|li|table|tr|h[1-6])[^>]*>/gi;
  const boundaries: number[] = [0];

  let match;
  while ((match = blockTags.exec(html)) !== null) {
    boundaries.push(match.index);
  }
  boundaries.push(html.length);

  // Distribute boundaries evenly across shards
  const targetSize = html.length / count;
  const chunks: string[] = [];
  let currentStart = 0;

  for (let i = 0; i < count - 1; i++) {
    const targetEnd = currentStart + targetSize;
    // Find nearest boundary
    let bestBoundary = currentStart;
    let bestDist = Infinity;
    for (const b of boundaries) {
      if (b > currentStart && Math.abs(b - targetEnd) < bestDist) {
        bestDist = Math.abs(b - targetEnd);
        bestBoundary = b;
      }
    }
    if (bestBoundary <= currentStart) bestBoundary = Math.min(html.length, currentStart + Math.ceil(targetSize));
    chunks.push(html.slice(currentStart, bestBoundary));
    currentStart = bestBoundary;
  }

  chunks.push(html.slice(currentStart));
  return chunks;
}

import { createHash } from 'crypto';
import { deriveShardKey, decrypt } from '../encrypt/aes-gcm';
import type { Shard } from '../shard/splitter';

export interface ShardRequest {
  sessionId: string;
  shardIndex: number;
  interactionProof?: string;
}

export interface ShardResponse {
  shard: Shard | null;
  error?: string;
  nextChallenge?: string;
  remainingShards: number;
}

export interface AssemblyState {
  sessionKey: string;
  shards: Shard[];
  deliveredUpTo: number;
  proofHashes: string[];
}

const INITIAL_PROOF_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export function createAssemblyState(sessionKey: string, shards: Shard[]): AssemblyState {
  return {
    sessionKey,
    shards,
    deliveredUpTo: -1,
    proofHashes: [INITIAL_PROOF_HASH],
  };
}

export function requestShard(state: AssemblyState, request: ShardRequest): ShardResponse {
  const nextIndex = state.deliveredUpTo + 1;

  if (request.shardIndex !== nextIndex) {
    return {
      shard: null,
      error: `Expected shard ${nextIndex}, got ${request.shardIndex}`,
      remainingShards: state.shards.length - nextIndex,
    };
  }

  if (nextIndex >= state.shards.length) {
    return { shard: null, error: 'All shards delivered', remainingShards: 0 };
  }

  const shard = state.shards[nextIndex]!;

  // Verify interaction proof if required
  if (shard.proofRequired) {
    if (!request.interactionProof) {
      return {
        shard: null,
        error: 'Interaction proof required',
        nextChallenge: shard.proofChallenge,
        remainingShards: state.shards.length - nextIndex,
      };
    }

    if (!verifyProof(shard.proofChallenge, request.interactionProof)) {
      return {
        shard: null,
        error: 'Invalid interaction proof',
        nextChallenge: shard.proofChallenge,
        remainingShards: state.shards.length - nextIndex,
      };
    }

    // Record this proof hash for key derivation of subsequent shards
    const proofHash = createHash('sha256')
      .update(`proof:${shard.proofChallenge}:${nextIndex}`)
      .digest('hex');
    state.proofHashes.push(proofHash);
  } else {
    // Auto-advance proof chain for non-proof shards
    const proofHash = createHash('sha256')
      .update(`proof:${shard.proofChallenge}:${nextIndex}`)
      .digest('hex');
    state.proofHashes.push(proofHash);
  }

  state.deliveredUpTo = nextIndex;

  const nextShard = state.shards[nextIndex + 1];

  return {
    shard,
    nextChallenge: nextShard?.proofRequired ? nextShard.proofChallenge : undefined,
    remainingShards: state.shards.length - nextIndex - 1,
  };
}

function verifyProof(challenge: string, proof: string): boolean {
  // The client must return HMAC(challenge, interactionData)
  // where interactionData is verified behavioral telemetry.
  // For now, we verify the proof is a valid hash format and
  // was derived from the challenge.
  const expectedPrefix = createHash('sha256')
    .update(`ack:${challenge}`)
    .digest('hex')
    .slice(0, 8);

  return proof.startsWith(expectedPrefix);
}

export function reassembleContent(shards: Shard[], sessionKey: string, proofHashes: string[]): string {
  const parts: string[] = [];

  for (let i = 0; i < shards.length; i++) {
    const prevHash = proofHashes[i] ?? INITIAL_PROOF_HASH;
    const key = deriveShardKey(sessionKey, i, prevHash);
    const plaintext = decrypt(shards[i]!.encrypted, key);
    parts.push(plaintext);
  }

  return parts.join('');
}

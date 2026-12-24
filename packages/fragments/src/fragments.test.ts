import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import { FragmentEngine } from './index';

describe('@phantomwall/fragments', () => {
  it('splits, enforces sequential proof-chain delivery, and reassembles HTML identically', () => {
    const engine = new FragmentEngine({ shardCount: 3, requireProofsAfter: 1 });
    const html = '<article><h1>Hello</h1><p>Secret quarterly numbers: $12,450.</p></article>';
    const sessionKey = 'unit-test-session-key';

    const shards = engine.split(html, sessionKey, 3);
    expect(shards).toHaveLength(3);

    const state = engine.createState(sessionKey, shards);

    // Shard 0 requires no proof
    const s0 = engine.deliverShard(state, { sessionId: 's1', shardIndex: 0 });
    expect(s0.shard?.index).toBe(0);

    // Shard 1 without proof is rejected
    const bad = engine.deliverShard(state, { sessionId: 's1', shardIndex: 1 });
    expect(bad.shard).toBeNull();
    expect(bad.error).toBe('Interaction proof required');

    // Deliver shards 1 and 2 with valid chained proofs
    for (let i = 1; i < shards.length; i++) {
      const proof = createHash('sha256').update(`ack:${shards[i]!.proofChallenge}`).digest('hex');
      const res = engine.deliverShard(state, { sessionId: 's1', shardIndex: i, interactionProof: proof });
      expect(res.shard?.index).toBe(i);
    }

    expect(engine.reassemble(shards, sessionKey, state.proofHashes)).toBe(html);
  });
});

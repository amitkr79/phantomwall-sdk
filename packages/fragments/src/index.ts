import { splitContent, type Shard, type SplitOptions } from './shard/splitter';
import {
  createAssemblyState,
  requestShard,
  reassembleContent,
  type AssemblyState,
  type ShardRequest,
  type ShardResponse,
} from './assembly/protocol';

export class FragmentEngine {
  private defaultShardCount: number;
  private requireProofsAfter: number;

  constructor(options: { shardCount?: number; requireProofsAfter?: number } = {}) {
    this.defaultShardCount = options.shardCount ?? 5;
    this.requireProofsAfter = options.requireProofsAfter ?? 1;
  }

  split(html: string, sessionKey: string, shardCount?: number): Shard[] {
    return splitContent(html, {
      shardCount: shardCount ?? this.defaultShardCount,
      sessionKey,
      requireProofsAfter: this.requireProofsAfter,
    });
  }

  createState(sessionKey: string, shards: Shard[]): AssemblyState {
    return createAssemblyState(sessionKey, shards);
  }

  deliverShard(state: AssemblyState, request: ShardRequest): ShardResponse {
    return requestShard(state, request);
  }

  reassemble(shards: Shard[], sessionKey: string, proofHashes: string[]): string {
    return reassembleContent(shards, sessionKey, proofHashes);
  }
}

export { splitContent } from './shard/splitter';
export { createAssemblyState, requestShard, reassembleContent } from './assembly/protocol';
export { encrypt, decrypt, deriveKey, deriveShardKey } from './encrypt/aes-gcm';
export type { Shard, SplitOptions, AssemblyState, ShardRequest, ShardResponse };
export type { EncryptedPayload } from './encrypt/aes-gcm';

import type { InteractionProof } from '@phantomwall/core';

export type ChallengeLevel = 'passive' | 'light' | 'active';

export interface PoiChallenge {
  id: string;
  difficulty: number;
  nonce: string;
  requiredProofTypes: string[];
  issuedAt: number;
  expiresAt: number;
  level?: ChallengeLevel;
  signature?: string;
}

export interface PoiSolution {
  challengeId: string;
  sessionId: string;
  proofDigest: string;
  interactionSummary: InteractionSummary;
  challenge: PoiChallenge;
  signature?: string;
  solvedAt: number;
}

interface InteractionSummary {
  mouseDistance: number;
  scrollDistance: number;
  focusCount: number;
  keypressCount: number;
  durationMs: number;
  entropyScore: number;
}

export class PoiSolver {
  private readonly usedChallengeIds = new Set<string>();

  async solve(
    challenge: PoiChallenge,
    proofs: InteractionProof[],
    sessionId: string,
  ): Promise<PoiSolution | null> {
    if (Date.now() > challenge.expiresAt) return null;
    // Replay protection: never solve the same challenge ID twice
    if (this.usedChallengeIds.has(challenge.id)) return null;

    const typesPresent = new Set(proofs.map(p => p.type));
    const hasRequired = challenge.requiredProofTypes.every(t =>
      typesPresent.has(t as InteractionProof['type']),
    );
    if (!hasRequired) return null;

    const summary = this.summarize(proofs);
    if (summary.entropyScore < challenge.difficulty * 0.1) return null;

    const level = challenge.level ?? 'passive';
    if (level === 'light' && summary.durationMs < 3000) return null;
    if (level === 'active' && (summary.mouseDistance <= 0 || summary.scrollDistance <= 0)) return null;

    const digest = await this.computeDigest(challenge, proofs);
    this.usedChallengeIds.add(challenge.id);

    return {
      challengeId: challenge.id,
      sessionId,
      proofDigest: digest,
      interactionSummary: summary,
      challenge,
      signature: challenge.signature,
      solvedAt: Date.now(),
    };
  }

  private summarize(proofs: InteractionProof[]): InteractionSummary {
    let mouseDistance = 0;
    let scrollDistance = 0;
    let focusCount = 0;
    let keypressCount = 0;

    const mouseProofs = proofs.filter(p => p.type === 'mouse');
    for (let i = 1; i < mouseProofs.length; i++) {
      const a = mouseProofs[i - 1]!.data as { x: number; y: number };
      const b = mouseProofs[i]!.data as { x: number; y: number };
      mouseDistance += Math.hypot(b.x - a.x, b.y - a.y);
    }

    const scrollProofs = proofs.filter(p => p.type === 'scroll');
    for (let i = 1; i < scrollProofs.length; i++) {
      const a = scrollProofs[i - 1]!.data as { y: number };
      const b = scrollProofs[i]!.data as { y: number };
      scrollDistance += Math.abs(b.y - a.y);
    }

    focusCount = proofs.filter(p => p.type === 'focus').length;
    keypressCount = proofs.filter(p => p.type === 'keypress').length;

    const timestamps = proofs.map(p => p.timestamp);
    const durationMs = timestamps.length > 1
      ? timestamps[timestamps.length - 1]! - timestamps[0]!
      : 0;

    const entropyScore = this.computeEntropy(proofs);

    return { mouseDistance, scrollDistance, focusCount, keypressCount, durationMs, entropyScore };
  }

  private computeEntropy(proofs: InteractionProof[]): number {
    if (proofs.length < 3) return 0;

    const intervals: number[] = [];
    for (let i = 1; i < proofs.length; i++) {
      intervals.push(proofs[i]!.timestamp - proofs[i - 1]!.timestamp);
    }

    const bins = 10;
    const min = Math.min(...intervals);
    const max = Math.max(...intervals);
    const range = max - min || 1;
    const counts = new Array<number>(bins).fill(0);

    for (const v of intervals) {
      const bin = Math.min(bins - 1, Math.floor(((v - min) / range) * bins));
      counts[bin]++;
    }

    let entropy = 0;
    for (const c of counts) {
      if (c === 0) continue;
      const p = c / intervals.length;
      entropy -= p * Math.log2(p);
    }
    return entropy;
  }

  private async computeDigest(
    challenge: PoiChallenge,
    proofs: InteractionProof[],
  ): Promise<string> {
    const payload = JSON.stringify({
      challengeId: challenge.id,
      nonce: challenge.nonce,
      proofHashes: proofs.map(p => p.hash),
    });

    const encoded = new TextEncoder().encode(payload);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
}

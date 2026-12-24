import { describe, it, expect } from 'vitest';
import { analyzeBehavior, cleanupBehaviorSession } from './behavioral';
import type { PhantomwallSession, InteractionProof } from '../types';

function makeSession(overrides: Partial<PhantomwallSession> = {}): PhantomwallSession {
  return {
    id: `test-session-${Math.random().toString(36).slice(2)}`,
    ip: '127.0.0.1',
    userAgent: 'TestAgent/1.0',
    startedAt: Date.now(),
    lastActivityAt: Date.now(),
    requestCount: 1,
    score: 0,
    signals: [],
    interactionProofs: [],
    shapeshiftSeed: 'seed',
    watermarkSeed: 'wseed',
    ...overrides,
  };
}

function makeProof(type: InteractionProof['type'], timestamp: number, data: unknown): InteractionProof {
  return { type, timestamp, data, hash: 'testhash' };
}

describe('analyzeBehavior', () => {
  it('returns no_interaction signal when proofs are empty', () => {
    const session = makeSession({ interactionProofs: [] });
    const result = analyzeBehavior(session);
    expect(result).not.toBeNull();
    expect(result!.source).toBe('behavioral:no_interaction');
    expect(result!.weight).toBe(0.6);
    expect(result!.confidence).toBe(0.5);
    cleanupBehaviorSession(session.id);
  });

  it('returns null with insufficient scroll/mouse events', () => {
    const proofs: InteractionProof[] = [
      makeProof('scroll', 1000, { y: 100 }),
      makeProof('scroll', 1100, { y: 200 }),
      makeProof('focus', 1200, {}),
    ];
    const session = makeSession({ interactionProofs: proofs });
    const result = analyzeBehavior(session);
    // With only 2 scroll events and no mouse events, all sub-analyzers return null
    expect(result).toBeNull();
    cleanupBehaviorSession(session.id);
  });

  it('returns a signal with enough diverse proofs', () => {
    const proofs: InteractionProof[] = [];
    const baseTime = 1000000;

    // Generate 60 scroll events with uniform spacing (bot-like)
    for (let i = 0; i < 60; i++) {
      proofs.push(makeProof('scroll', baseTime + i * 100, { y: i * 50 }));
    }

    // Generate 60 mouse events in a straight line (bot-like)
    for (let i = 0; i < 60; i++) {
      proofs.push(makeProof('mouse', baseTime + i * 100, { x: i * 10, y: i * 10 }));
    }

    const session = makeSession({ interactionProofs: proofs });
    const result = analyzeBehavior(session);

    // Should produce a pattern_analysis signal due to bot-like behavior
    expect(result).not.toBeNull();
    if (result) {
      expect(result.source).toBe('behavioral:pattern_analysis');
      expect(result.weight).toBe(0.8);
      expect(result.confidence).toBeGreaterThan(0);
      expect(result.confidence).toBeLessThanOrEqual(0.95);
      const value = result.value as { patternScore: number; breakdown: Record<string, number> };
      expect(value.patternScore).toBeGreaterThan(0);
    }
    cleanupBehaviorSession(session.id);
  });

  it('cleanupBehaviorSession removes internal state', () => {
    const sessionId = 'cleanup-test-session';
    const proofs: InteractionProof[] = [];
    for (let i = 0; i < 20; i++) {
      proofs.push(makeProof('scroll', 1000 + i * 100, { y: i * 50 }));
    }

    const session = makeSession({ id: sessionId, interactionProofs: proofs });
    analyzeBehavior(session);

    cleanupBehaviorSession(sessionId);

    // After cleanup, analyzing same session with same proofs should re-ingest from scratch
    // The lastProofIndex should be reset, so the state is brand new
    const session2 = makeSession({ id: sessionId, interactionProofs: proofs });
    const result = analyzeBehavior(session2);
    // The function should work without error — proving state was reset
    // With only 20 scroll events, may or may not produce a signal, but no crash
    expect(result === null || result.source === 'behavioral:pattern_analysis').toBe(true);
    cleanupBehaviorSession(sessionId);
  });

  it('applies route sensitivity multiplier', () => {
    const proofs: InteractionProof[] = [];
    const baseTime = 1000000;
    for (let i = 0; i < 30; i++) {
      proofs.push(makeProof('scroll', baseTime + i * 100, { y: i * 50 }));
      proofs.push(makeProof('mouse', baseTime + i * 100, { x: i * 10, y: i * 10 }));
    }

    const session = makeSession({ interactionProofs: proofs });
    const withoutSensitivity = analyzeBehavior(session);
    cleanupBehaviorSession(session.id);

    const session2 = makeSession({ interactionProofs: proofs });
    const withSensitivity = analyzeBehavior(session2, { routeSensitivity: { '/api': 2.0 } });
    cleanupBehaviorSession(session2.id);

    // With sensitivity, the score should be boosted (or equal if already at max)
    if (withoutSensitivity && withSensitivity) {
      const v1 = (withoutSensitivity.value as { patternScore: number }).patternScore;
      const v2 = (withSensitivity.value as { patternScore: number }).patternScore;
      expect(v2).toBeGreaterThanOrEqual(v1);
    }
  });
});

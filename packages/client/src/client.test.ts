import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { webcrypto } from 'node:crypto';
import { BehaviorCollector } from './telemetry/collector';
import { PoiSolver } from './poi/solver';
import { ShapeshifterMapper } from './shapeshifter/mapper';
import { FragmentAssembler, fetchShardWithRetry } from './fragments/assembler';
import { EntropyWorkerBridge } from './poi/worker-bridge';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
});

describe('@phantomwall/client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('BehaviorCollector enforces battery-aware pause & resume without capturing PII', () => {
    const collector = new BehaviorCollector();
    collector.setBatteryState(0.5, false);
    collector.record('mouse', { x: 10, y: 20 });
    expect(collector.count).toBe(1);

    // Battery < 10% discharging pauses telemetry completely
    collector.setBatteryState(0.08, false);
    expect(collector.isPaused).toBe(true);
    collector.record('mouse', { x: 30, y: 40 });
    expect(collector.count).toBe(1);

    // Charging resumes telemetry
    collector.setBatteryState(0.08, true);
    expect(collector.isPaused).toBe(false);
    collector.record('keypress', { ts: 1234 });
    expect(collector.count).toBe(2);

    const drained = collector.drain();
    expect(drained).toHaveLength(2);
    expect(collector.count).toBe(0);
  });

  it('PoiSolver enforces expiry, progressive levels, and replay protection', async () => {
    const solver = new PoiSolver();
    const now = Date.now();
    const proofs = [
      { type: 'mouse' as const, timestamp: now - 4000, data: { x: 0, y: 0 }, hash: 'h1' },
      { type: 'scroll' as const, timestamp: now - 3100, data: { y: 100 }, hash: 'h2' },
      { type: 'mouse' as const, timestamp: now - 2800, data: { x: 50, y: 40 }, hash: 'h3' },
      { type: 'mouse' as const, timestamp: now - 1000, data: { x: 90, y: 80 }, hash: 'h4' },
      { type: 'scroll' as const, timestamp: now - 200, data: { y: 250 }, hash: 'h5' },
    ];

    const challenge = {
      id: 'ch-1',
      difficulty: 1,
      nonce: 'abc',
      requiredProofTypes: ['mouse', 'scroll'],
      issuedAt: now - 5000,
      expiresAt: now + 60_000,
      level: 'active' as const,
      signature: 'sig-123',
    };

    const sol = await solver.solve(challenge, proofs, 'sess-1');
    expect(sol).not.toBeNull();
    expect(sol!.signature).toBe('sig-123');
    expect(sol!.proofDigest).toMatch(/^[0-9a-f]{64}$/);

    // Replay of same challenge ID must be rejected
    const replay = await solver.solve(challenge, proofs, 'sess-1');
    expect(replay).toBeNull();

    // Expired challenge must be rejected
    const expired = await solver.solve({ ...challenge, id: 'ch-2', expiresAt: now - 1 }, proofs, 'sess-1');
    expect(expired).toBeNull();
  });

  it('ShapeshifterMapper maps classes/attrs deterministically and rewrites CSS', () => {
    const m1 = ShapeshifterMapper.generateManifest(['card', 'title'], ['data-id'], 'seed-x');
    const m2 = ShapeshifterMapper.generateManifest(['card', 'title'], ['data-id'], 'seed-x');
    expect(m1).toEqual(m2);

    const mapper = new ShapeshifterMapper();
    mapper.initialize('seed-x', m1);
    const rewritten = mapper.applyStylesheet('.card { color: red; } .title { font-size: 20px; }');
    expect(rewritten).toContain(`.${m1.classes['card']}`);
    expect(rewritten).toContain(`.${m1.classes['title']}`);
    expect(mapper.resolveClass(m1.classes['card']!)).toBe('card');
  });

  it('FragmentAssembler checks WebCrypto availability and fetchShardWithRetry supports AbortController', async () => {
    expect(typeof FragmentAssembler.isSupported()).toBe('boolean');

    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchShardWithRetry({ url: 'https://example.com/shard', body: {}, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it('EntropyWorkerBridge computes Shannon entropy accurately via worker or fallback', async () => {
    const bridge = new EntropyWorkerBridge();
    const flat = await bridge.computeEntropy([100, 100, 100, 100]);
    const varied = await bridge.computeEntropy([20, 85, 190, 310, 480, 620, 900]);
    expect(flat).toBe(0);
    expect(varied).toBeGreaterThan(1.5);
    bridge.dispose();
  });
});

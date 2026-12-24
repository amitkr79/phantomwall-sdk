import { describe, it, expect } from 'vitest';
import {
  computeThreatScore,
  classifyThreat,
  classifyCategory,
  makeDecision,
  assessThreat,
} from './scorer';
import type {
  ThreatSignal,
  PhantomwallConfig,
  PhantomwallSession,
} from '../types';

function makeSignal(overrides: Partial<ThreatSignal> = {}): ThreatSignal {
  return {
    source: 'test:signal',
    weight: 0.8,
    confidence: 0.9,
    value: { patternScore: 0.7 },
    timestamp: Date.now(),
    ...overrides,
  };
}

function makeConfig(overrides: Partial<PhantomwallConfig> = {}): PhantomwallConfig {
  return {
    mode: 'hybrid',
    detection: { behavioral: true, fingerprint: true, rateAnalysis: true, tlsFingerprint: true },
    protection: { domShapeshifting: true, contentFragments: false, proofOfInteraction: true, watermarking: true, poisoning: true },
    thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
    allowlist: [],
    seo: { allowVerifiedSearchBots: true, verifyViaDNS: true, verifyViaASN: true, allowedBotPatterns: [] },
    logging: { level: 'silent' },
    ...overrides,
  };
}

function makeSession(overrides: Partial<PhantomwallSession> = {}): PhantomwallSession {
  return {
    id: 'sess-1',
    ip: '1.2.3.4',
    userAgent: 'test',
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

describe('computeThreatScore', () => {
  it('returns 0 for empty signals', () => {
    expect(computeThreatScore([])).toBe(0);
  });

  it('computes weighted score for a single signal', () => {
    const score = computeThreatScore([makeSignal()]);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it('count multiplier increases score with more signals', () => {
    const single = computeThreatScore([makeSignal()]);
    const double = computeThreatScore([makeSignal(), makeSignal({ source: 'test:b' })]);
    expect(double).toBeGreaterThanOrEqual(single);
  });

  it('caps at 100', () => {
    const signals = Array.from({ length: 10 }, (_, i) =>
      makeSignal({ source: `s${i}`, weight: 1, confidence: 1, value: { patternScore: 1 } }),
    );
    expect(computeThreatScore(signals)).toBeLessThanOrEqual(100);
  });
});

describe('classifyThreat', () => {
  it('returns none for score < 20', () => { expect(classifyThreat(0)).toBe('none'); expect(classifyThreat(19)).toBe('none'); });
  it('returns low for 20-44', () => { expect(classifyThreat(20)).toBe('low'); expect(classifyThreat(44)).toBe('low'); });
  it('returns medium for 45-69', () => { expect(classifyThreat(45)).toBe('medium'); expect(classifyThreat(69)).toBe('medium'); });
  it('returns high for 70-89', () => { expect(classifyThreat(70)).toBe('high'); expect(classifyThreat(89)).toBe('high'); });
  it('returns critical for 90+', () => { expect(classifyThreat(90)).toBe('critical'); expect(classifyThreat(100)).toBe('critical'); });
});

describe('classifyCategory', () => {
  it('returns human for no signals and low score', () => {
    expect(classifyCategory([], 0)).toBe('human');
  });

  it('returns unknown for high score with no category info', () => {
    expect(classifyCategory([], 50)).toBe('unknown');
  });

  it('extracts category from signal value', () => {
    const sig = makeSignal({ value: { category: 'ai_scraper' } });
    expect(classifyCategory([sig], 50)).toBe('ai_scraper');
  });

  it('uses CATEGORY_SIGNAL_MAP for known sources', () => {
    const sig = makeSignal({ source: 'tls:known_bot' });
    expect(classifyCategory([sig], 50)).toBe('headless_browser');
  });
});

describe('makeDecision', () => {
  it('allows clean sessions', () => {
    const d = makeDecision(0, makeConfig(), makeSession({ score: 0 }), []);
    expect(d.action).toBe('allow');
  });

  it('blocks at score >= 90', () => {
    const d = makeDecision(92, makeConfig(), makeSession(), [makeSignal()]);
    expect(d.action).toBe('block');
  });

  it('poisons at score >= 75 when poisoning enabled', () => {
    const d = makeDecision(78, makeConfig(), makeSession(), [makeSignal()]);
    expect(d.action).toBe('poison');
  });

  it('degrades at score >= 60', () => {
    const d = makeDecision(65, makeConfig({ protection: { domShapeshifting: true, contentFragments: false, proofOfInteraction: true, watermarking: true, poisoning: false } }), makeSession(), [makeSignal()]);
    expect(d.action).toBe('degrade');
  });

  it('challenges at score >= 40 when proofOfInteraction enabled', () => {
    const d = makeDecision(45, makeConfig({ protection: { domShapeshifting: true, contentFragments: false, proofOfInteraction: true, watermarking: true, poisoning: false } }), makeSession(), [makeSignal()]);
    expect(d.action).toBe('challenge');
  });

  it('monitors at score >= 15', () => {
    const d = makeDecision(18, makeConfig({ protection: { domShapeshifting: true, contentFragments: false, proofOfInteraction: false, watermarking: true, poisoning: false } }), makeSession(), [makeSignal()]);
    expect(d.action).toBe('monitor');
  });
});

describe('assessThreat', () => {
  it('integrates scoring, classification, and decision', () => {
    const session = makeSession();
    const signals = [makeSignal({ weight: 1, confidence: 1, value: { patternScore: 1 } })];
    const result = assessThreat(session, signals, makeConfig());
    expect(result.sessionId).toBe(session.id);
    expect(result.score).toBeGreaterThan(0);
    expect(result.level).toBeDefined();
    expect(result.decision.action).toBeDefined();
  });
});

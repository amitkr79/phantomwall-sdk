import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { computeThreatScore, classifyThreat, makeDecision } from '../scoring/scorer';
import { analyzeFingerprint } from '../detection/fingerprint';
import type { PhantomwallConfig, PhantomwallSession, ThreatSignal } from '../types';

interface FixtureFile {
  scoringCases: Array<{
    name: string;
    signals: Array<{ source: string; weight: number; confidence: number; score: number }>;
    expectedScore: number;
    expectedLevel: string;
    expectedAction: string;
  }>;
  fingerprintCases: Array<{
    name: string;
    userAgent: string;
    headers: Record<string, string>;
    expectedBotName: string | null;
    expectedCategory: string | null;
  }>;
}

const fixtures = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../tests/conformance/fixtures.json'), 'utf-8'),
) as FixtureFile;

const defaultConfig: PhantomwallConfig = {
  mode: 'hybrid',
  detection: { behavioral: true, fingerprint: true, rateAnalysis: true, tlsFingerprint: true },
  protection: { domShapeshifting: true, contentFragments: false, proofOfInteraction: true, watermarking: true, poisoning: false },
  thresholds: { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 },
  allowlist: [],
  seo: { allowVerifiedSearchBots: true, verifyViaDNS: true, verifyViaASN: true, allowedBotPatterns: ['googlebot'] },
  logging: { level: 'silent' },
};

const emptySession: PhantomwallSession = {
  id: 'conformance-sess',
  ip: '198.51.100.1',
  userAgent: 'Test',
  startedAt: 0,
  lastActivityAt: 0,
  requestCount: 1,
  score: 0,
  signals: [],
  interactionProofs: [],
  shapeshiftSeed: 's',
  watermarkSeed: 'w',
};

describe('Cross-language conformance fixtures (TypeScript)', () => {
  for (const tc of fixtures.scoringCases) {
    it(`scoring: ${tc.name}`, () => {
      const signals: ThreatSignal[] = tc.signals.map(s => ({
        source: s.source,
        weight: s.weight,
        confidence: s.confidence,
        value: { score: s.score },
        timestamp: 0,
      }));
      const score = computeThreatScore(signals);
      const level = classifyThreat(score);
      const decision = makeDecision(score, defaultConfig, emptySession, signals);
      expect(score).toBe(tc.expectedScore);
      expect(level).toBe(tc.expectedLevel);
      expect(decision.action).toBe(tc.expectedAction);
    });
  }

  for (const tc of fixtures.fingerprintCases) {
    it(`fingerprint: ${tc.name}`, () => {
      const sig = analyzeFingerprint({
        ip: '198.51.100.1',
        method: 'GET',
        url: '/',
        headers: {
          'user-agent': tc.userAgent,
          'accept-language': 'en-US',
          'accept-encoding': 'gzip',
          'sec-fetch-mode': 'navigate',
          ...tc.headers,
        },
      });
      if (tc.expectedBotName === null) {
        expect(sig?.source ?? '').not.toContain('known_bot');
      } else {
        expect(sig).not.toBeNull();
        expect(sig!.source).toContain('known_bot');
        expect((sig!.value as { botName: string }).botName).toBe(tc.expectedBotName);
        expect((sig!.value as { category: string }).category).toBe(tc.expectedCategory);
      }
    });
  }
});

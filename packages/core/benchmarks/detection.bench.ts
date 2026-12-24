import { bench, describe } from 'vitest';
import {
  Phantomwall,
  analyzeBehavior,
  analyzeFingerprint,
  analyzeTlsFingerprint,
  analyzeRate,
  trackRequest,
} from '../src';
import type { InteractionProof, PhantomwallRequest, PhantomwallSession } from '../src/types';

function makeHumanProofs(count = 40): InteractionProof[] {
  const proofs: InteractionProof[] = [];
  let t = 1_700_000_000_000;
  let y = 0;
  let x = 120;
  let my = 200;

  for (let i = 0; i < count; i++) {
    t += 80 + ((i * 53) % 290);
    if (i % 2 === 0) {
      y += Math.max(5, 60 - i * 1.1);
      proofs.push({ type: 'scroll', timestamp: t, data: { y }, hash: `h${i}` });
    } else {
      x += 12 + Math.sin(i * 0.7) * 8;
      my += 9 + Math.cos(i * 0.5) * 6;
      proofs.push({ type: 'mouse', timestamp: t, data: { x, y: my }, hash: `h${i}` });
    }
  }
  return proofs;
}

const sampleSession: PhantomwallSession = {
  id: 'bench-session-1',
  ip: '203.0.113.10',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  startedAt: 1_700_000_000_000,
  lastActivityAt: 1_700_000_010_000,
  requestCount: 5,
  score: 0,
  signals: [],
  interactionProofs: makeHumanProofs(40),
  shapeshiftSeed: 'bench-seed',
  watermarkSeed: 'bench-wseed',
};

const sampleRequest: PhantomwallRequest = {
  ip: sampleSession.ip,
  method: 'GET',
  url: '/products/widget-42',
  headers: {
    host: 'example.com',
    'user-agent': sampleSession.userAgent,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    'accept-encoding': 'gzip, deflate, br',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126"',
    connection: 'keep-alive',
  },
  tlsFingerprint: 't13d1516h2_8daaf6152771_b0da82dd1658',
};

trackRequest(sampleSession.id, '/');
trackRequest(sampleSession.id, '/products');
trackRequest(sampleSession.id, '/products/widget-42');

const engine = new Phantomwall({ logging: { level: 'silent' } });

describe('Core detection benchmarks', () => {
  bench('analyzeBehavior (40 human proofs)', () => {
    analyzeBehavior(sampleSession);
  });

  bench('analyzeFingerprint (trie lookup + header checks)', () => {
    analyzeFingerprint(sampleRequest);
  });

  bench('analyzeTlsFingerprint (JA4 parse)', () => {
    analyzeTlsFingerprint(sampleRequest);
  });

  bench('analyzeRate (sliding window + entropy)', () => {
    analyzeRate(sampleSession);
  });

  bench('Phantomwall.evaluate (full pipeline)', async () => {
    await engine.evaluate(sampleRequest);
  });
});

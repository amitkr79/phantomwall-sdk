import { describe, it, expect } from 'vitest';
import { Phantomwall } from '../engine/phantomwall';
import type { InteractionProof, PhantomwallRequest } from '../types';

const BROWSER_USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
];

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function generateHumanProofs(seed: number): InteractionProof[] {
  const rand = seededRandom(seed);
  const proofs: InteractionProof[] = [];
  let t = 1_700_000_000_000 + Math.floor(rand() * 100_000);
  let y = 0;
  let x = 200 + rand() * 300;
  let my = 150 + rand() * 200;

  for (let i = 0; i < 40; i++) {
    t += 45 + Math.floor(rand() * 650);
    if (i % 2 === 0) {
      const decel = Math.max(4, (1 - i / 50) * 90 + (rand() - 0.5) * 18);
      y += decel;
      proofs.push({ type: 'scroll', timestamp: t, data: { y }, hash: `p-${seed}-${i}` });
    } else {
      x += (rand() - 0.4) * 35;
      my += (rand() - 0.4) * 28;
      proofs.push({ type: 'mouse', timestamp: t, data: { x, y: my }, hash: `p-${seed}-${i}` });
    }
  }
  return proofs;
}

function buildBrowserRequest(index: number): PhantomwallRequest {
  const ua = BROWSER_USER_AGENTS[index % BROWSER_USER_AGENTS.length]!;
  return {
    ip: `198.51.100.${(index % 250) + 1}`,
    method: 'GET',
    url: `/articles/post-${index}`,
    headers: {
      host: 'example.com',
      'user-agent': ua,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': index % 3 === 0 ? 'en-US,en;q=0.9' : 'en-GB,en;q=0.8',
      'accept-encoding': 'gzip, deflate, br',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'same-origin',
      connection: 'keep-alive',
    },
  };
}

describe('False positive corpus (120 simulated browser sessions)', () => {
  it('never hard-blocks or poisons legitimate browser traffic', async () => {
    const engine = new Phantomwall({ logging: { level: 'silent' } });
    const sessionCount = 120;
    let blocked = 0;
    let poisoned = 0;

    for (let i = 0; i < sessionCount; i++) {
      const req = buildBrowserRequest(i);
      const session = engine.getOrCreateSession(req.ip, req.headers['user-agent'] as string);
      session.interactionProofs = generateHumanProofs(1000 + i);

      const { assessment } = await engine.evaluate(req);
      if (assessment.decision.action === 'block') blocked++;
      if (assessment.decision.action === 'poison') poisoned++;
    }

    expect(blocked).toBe(0);
    expect(poisoned).toBe(0);
  });
});

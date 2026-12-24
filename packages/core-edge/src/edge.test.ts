import { describe, it, expect, beforeAll } from 'vitest';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
});
import {
  EdgePhantomwall,
  computeEdgeScore,
  classifyEdgeThreat,
  decideEdgeAction,
  signEdgeHmac,
  verifyEdgeHmac,
  createCloudflareWorkerHandler,
  createVercelEdgeMiddleware,
  createCloudFrontHandler,
  createDenoHandler,
} from './index';

describe('@phantomwall/core-edge', () => {
  it('matches cross-language conformance scoring fixtures and initializes under 50ms', () => {
    const start = performance.now();
    const engine = new EdgePhantomwall();
    const initMs = performance.now() - start;
    expect(initMs).toBeLessThan(50);

    const fixtures = JSON.parse(
      readFileSync(resolve(__dirname, '../../../tests/conformance/fixtures.json'), 'utf-8'),
    ) as {
      scoringCases: Array<{
        name: string;
        signals: Array<{ source: string; weight: number; confidence: number; score: number }>;
        expectedScore: number;
        expectedLevel: string;
        expectedAction: string;
      }>;
    };

    const th = { challengeAt: 40, degradeAt: 60, poisonAt: 75, blockAt: 90 };
    for (const tc of fixtures.scoringCases) {
      const score = computeEdgeScore(tc.signals);
      expect(score, tc.name).toBe(tc.expectedScore);
      expect(classifyEdgeThreat(score), tc.name).toBe(tc.expectedLevel);
      expect(decideEdgeAction(score, th, false, true, tc.signals), tc.name).toBe(tc.expectedAction);
    }

    const bot = engine.evaluateHeaders({ 'user-agent': 'GPTBot/1.0' });
    expect(bot.action).toBe('block');
    const chrome = engine.evaluateHeaders({ 'user-agent': 'Mozilla/5.0 Chrome/126.0' });
    expect(chrome.action).toBe('allow');
  });

  it('signs and verifies WebCrypto HMAC-SHA256 in constant time', async () => {
    const sig = await signEdgeHmac('edge-secret', 'payload-1');
    expect(await verifyEdgeHmac('edge-secret', 'payload-1', sig)).toBe(true);
    expect(await verifyEdgeHmac('edge-secret', 'tampered', sig)).toBe(false);
  });

  it('works cleanly across Cloudflare, Vercel Edge, CloudFront, and Deno adapters', async () => {
    const cf = createCloudflareWorkerHandler();
    const cfBot = await cf.fetch(new Request('https://example.com/', { headers: { 'user-agent': 'GPTBot/1.0' } }));
    expect(cfBot.status).toBe(403);
    const cfOk = await cf.fetch(new Request('https://example.com/', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0' } }));
    expect(cfOk.status).toBe(200);

    const vercel = createVercelEdgeMiddleware();
    expect((await vercel(new Request('https://example.com/', { headers: { 'user-agent': 'ClaudeBot/1.0' } }))).status).toBe(403);
    expect((await vercel(new Request('https://example.com/', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0' } }))).headers.get('x-middleware-next')).toBe('1');

    const cfFn = createCloudFrontHandler();
    const blocked = cfFn({ request: { uri: '/', method: 'GET', headers: { 'user-agent': { value: 'GPTBot/1.0' } } } });
    expect('statusCode' in blocked && blocked.statusCode).toBe(403);

    const deno = createDenoHandler(() => new Response('deno-ok'));
    const denoResp = await deno(new Request('https://example.com/', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0' } }));
    expect(await denoResp.text()).toBe('deno-ok');
  });
});

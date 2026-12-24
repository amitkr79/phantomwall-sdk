import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import {
  PhantomwallMiddleware,
  type NormalizedRequest,
  type NormalizedResponse,
} from './phantomwall-middleware';
import { calculateAdaptiveShardCount, solveShardProof } from '../transform/fragments';
import type { SearchBotBypassEvent } from '../seo/hybrid';

function mockResponse(): NormalizedResponse & { headers: Record<string, string>; body: string } {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(body?: string) {
      if (body) this.body = body;
    },
  };
}

const SAMPLE_HTML = '<html><head><style>.price { color: green; }</style></head><body><main class="box"><p class="price">$299.99</p></main></body></html>';

describe('Phase 2 middleware integration', () => {
  it('supports adaptive shard counts bounded between 2 and 20', () => {
    expect(calculateAdaptiveShardCount(100)).toBe(2);
    expect(calculateAdaptiveShardCount(1500)).toBe(3);
    expect(calculateAdaptiveShardCount(50_000)).toBe(20);
  });

  it('transforms HTML in normal (shapeshift) and canvas modes', async () => {
    const mw = new PhantomwallMiddleware({
      config: {
        mode: 'normal',
        protection: {
          domShapeshifting: true,
          contentFragments: false,
          proofOfInteraction: true,
          watermarking: false,
          poisoning: false,
        },
        logging: { level: 'silent' },
      },
      routeModes: [{ match: '/dashboard/*', mode: 'canvas' }],
    });

    const reqNormal: NormalizedRequest = {
      ip: '198.51.100.10',
      method: 'GET',
      url: '/pricing',
      headers: {
        'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
        'accept-language': 'en-US',
        'accept-encoding': 'gzip',
        'sec-fetch-mode': 'navigate',
      },
    };
    const resNormal = mockResponse();
    const evalNormal = await mw.handle(reqNormal, resNormal);
    expect(evalNormal).not.toBeNull();

    const htmlNormal = await mw.transformHtml(SAMPLE_HTML, evalNormal!, '/pricing');
    expect(htmlNormal).not.toContain('class="price"');
    expect(htmlNormal).toContain('data-session=');

    const htmlCanvas = await mw.transformHtml(SAMPLE_HTML, evalNormal!, '/dashboard/home');
    expect(htmlCanvas).toContain('data-phantomwall-mode="canvas"');
    expect(htmlCanvas).toContain('@media print');
  });

  it('delivers fragments sequentially via /__phantomwall/shard PoW proof chain', async () => {
    const mw = new PhantomwallMiddleware({
      config: { mode: 'fragmented', logging: { level: 'silent' } },
      fragmentRequireProofsAfter: 1,
      fragmentProofDifficulty: 2,
    });

    const pageReq: NormalizedRequest = {
      ip: '198.51.100.20',
      method: 'GET',
      url: '/report',
      headers: {
        'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
        'accept-language': 'en-US',
        'accept-encoding': 'gzip',
        'sec-fetch-mode': 'navigate',
      },
    };
    const pageRes = mockResponse();
    const result = await mw.handle(pageReq, pageRes);
    expect(result).not.toBeNull();

    const shell = await mw.transformHtml(SAMPLE_HTML.repeat(10), result!, '/report');
    expect(shell).toContain('data-phantomwall-mode="fragmented"');
    expect(shell).toContain('__phantomwall_fragment_meta');

    const cookie = `__phantomwall_sid=${result!.session.id}`;

    // GET metadata
    const metaRes = mockResponse();
    await mw.handle({ ip: '198.51.100.20', method: 'GET', url: '/__phantomwall/shard', headers: { cookie } }, metaRes);
    expect(metaRes.statusCode).toBe(200);
    const meta = JSON.parse(metaRes.body) as {
      totalShards: number;
      firstChallenge: string;
      proofDifficulty: number;
    };
    expect(meta.totalShards).toBeGreaterThanOrEqual(2);
    expect(meta.proofDifficulty).toBe(2);

    // POST shard 0 (no proof required)
    const s0Res = mockResponse();
    await mw.handle(
      { ip: '198.51.100.20', method: 'POST', url: '/__phantomwall/shard', headers: { cookie }, body: { shardIndex: 0 } },
      s0Res,
    );
    expect(s0Res.statusCode).toBe(200);
    const s0 = JSON.parse(s0Res.body) as { shard: { index: number }; nextChallenge: string };
    expect(s0.shard.index).toBe(0);

    // POST shard 1 WITHOUT proof → rejected (403)
    const s1Bad = mockResponse();
    await mw.handle(
      { ip: '198.51.100.20', method: 'POST', url: '/__phantomwall/shard', headers: { cookie }, body: { shardIndex: 1 } },
      s1Bad,
    );
    expect(s1Bad.statusCode).toBe(403);

    // POST shard 1 WITH legacy un-mined proof → rejected (403)
    const legacyProof = createHash('sha256').update(`ack:${s0.nextChallenge}`).digest('hex');
    const s1Legacy = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.20',
        method: 'POST',
        url: '/__phantomwall/shard',
        headers: { cookie },
        body: { shardIndex: 1, interactionProof: legacyProof },
      },
      s1Legacy,
    );
    expect(s1Legacy.statusCode).toBe(403);

    // POST shard 1 WITH valid PoW-bound proof → allowed (200)
    const validProof = solveShardProof(s0.nextChallenge, 2);
    const s1Ok = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.20',
        method: 'POST',
        url: '/__phantomwall/shard',
        headers: { cookie },
        body: { shardIndex: 1, interactionProof: validProof },
      },
      s1Ok,
    );
    expect(s1Ok.statusCode).toBe(200);
  });

  it('verifies real search bots and blocks/protects spoofed search bots in hybrid mode', async () => {
    const bypassLog: SearchBotBypassEvent[] = [];
    const mw = new PhantomwallMiddleware({
      config: {
        mode: 'hybrid',
        seo: { allowVerifiedSearchBots: true, verifyViaDNS: false, verifyViaASN: true, allowedBotPatterns: ['googlebot'] },
        logging: { level: 'silent' },
      },
      debugHeaders: true,
      onSearchBotVerified: (ev) => bypassLog.push(ev),
    });

    // Real Googlebot IP (66.249.x.x)
    const realRes = mockResponse();
    const realEval = await mw.handle(
      {
        ip: '66.249.66.1',
        method: 'GET',
        url: '/blog/hello',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      },
      realRes,
    );
    expect(realEval).not.toBeNull();
    expect(realRes.headers['x-phantomwall-seo']).toBe('verified:googlebot:asn');
    expect(bypassLog).toHaveLength(1);

    const cleanHtml = await mw.transformHtml(SAMPLE_HTML, realEval!, '/blog/hello', { verifiedSearchBot: true });
    expect(cleanHtml).toBe(SAMPLE_HTML);

    // Fake Googlebot IP (203.0.113.99)
    const fakeRes = mockResponse();
    await mw.handle(
      {
        ip: '203.0.113.99',
        method: 'GET',
        url: '/blog/hello',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      },
      fakeRes,
    );
    expect(fakeRes.headers['x-phantomwall-seo']).toBe('unverified');
    expect(bypassLog).toHaveLength(1);
  });

  it('protects /__phantomwall/verify with bearer auth and reports poisoned hashes', async () => {
    const mw = new PhantomwallMiddleware({
      config: { mode: 'normal', logging: { level: 'silent' } },
      adminToken: 'super-secret-token',
      routeSeverities: [{ match: '/pricing/*', intensity: 'heavy' }],
    });

    const sample = '<html><body><p>Price $99.99</p></body></html>';
    const hash = createHash('sha256').update(sample).digest('hex');
    mw.recordPoisonedHash(hash);

    // Unauthorized request
    const unauth = mockResponse();
    await mw.handle(
      { ip: '198.51.100.50', method: 'POST', url: '/__phantomwall/verify', headers: {}, body: { contentHash: hash } },
      unauth,
    );
    expect(unauth.statusCode).toBe(401);

    // Authorized request for poisoned hash
    const okPoisoned = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.50',
        method: 'POST',
        url: '/__phantomwall/verify',
        headers: { authorization: 'Bearer super-secret-token' },
        body: { contentHash: hash },
      },
      okPoisoned,
    );
    expect(okPoisoned.statusCode).toBe(200);
    expect(JSON.parse(okPoisoned.body)).toEqual({ hash, poisoned: true });

    // Authorized request for clean content
    const okClean = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.50',
        method: 'POST',
        url: '/__phantomwall/verify',
        headers: { authorization: 'Bearer super-secret-token' },
        body: { content: 'unseen original text' },
      },
      okClean,
    );
    expect(okClean.statusCode).toBe(200);
    expect(JSON.parse(okClean.body).poisoned).toBe(false);
  });
});

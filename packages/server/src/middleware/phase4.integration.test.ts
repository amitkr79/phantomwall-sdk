import { describe, it, expect } from 'vitest';
import {
  PhantomwallMiddleware,
  type NormalizedResponse,
} from './phantomwall-middleware';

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

describe('Phase 4 middleware production hardening', () => {
  it('serves /__phantomwall/health and opt-in /__phantomwall/metrics endpoints', async () => {
    const mw = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      enableMetricsEndpoint: true,
    });

    await mw.handle(
      { ip: '198.51.100.1', method: 'GET', url: '/hello', headers: { 'user-agent': 'GPTBot/1.0' } },
      mockResponse(),
    );

    const health = mockResponse();
    await mw.handle({ ip: '127.0.0.1', method: 'GET', url: '/__phantomwall/health', headers: {} }, health);
    expect(health.statusCode).toBe(200);
    const body = JSON.parse(health.body) as { status: string; version: string; circuitBreakerOpen: boolean };
    expect(body.status).toBe('ok');
    expect(body.circuitBreakerOpen).toBe(false);

    const metrics = mockResponse();
    await mw.handle({ ip: '127.0.0.1', method: 'GET', url: '/__phantomwall/metrics', headers: {} }, metrics);
    expect(metrics.statusCode).toBe(200);
    expect(metrics.body).toContain('phantomwall_requests_total 1');
  });

  it('skips only genuine WebSocket upgrades and multipart/form-data mutations', async () => {
    const mw = new PhantomwallMiddleware({ config: { logging: { level: 'silent' } } });

    // Genuine WebSocket upgrade
    const wsRes = mockResponse();
    const wsOut = await mw.handle(
      {
        ip: '198.51.100.2',
        method: 'GET',
        url: '/ws',
        headers: {
          upgrade: 'websocket',
          connection: 'Upgrade',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        },
      },
      wsRes,
    );
    expect(wsOut).toBeNull();
    expect(wsRes.statusCode).toBe(200);

    // Spoofed WebSocket header (missing connection/key) MUST NOT bypass
    const fakeWsRes = mockResponse();
    const fakeWsOut = await mw.handle(
      { ip: '198.51.100.2', method: 'GET', url: '/secret', headers: { upgrade: 'websocket', 'user-agent': 'GPTBot/1.0' } },
      fakeWsRes,
    );
    expect(fakeWsOut).toBeNull();
    expect(fakeWsRes.statusCode).toBe(403);

    // Genuine multipart upload
    const uploadRes = mockResponse();
    const uploadOut = await mw.handle(
      {
        ip: '198.51.100.3',
        method: 'POST',
        url: '/upload',
        headers: { 'content-type': 'multipart/form-data; boundary=----abc' },
      },
      uploadRes,
    );
    expect(uploadOut).toBeNull();
    expect(uploadRes.statusCode).toBe(200);

    // Spoofed GET with multipart content-type MUST NOT bypass
    const fakeUploadRes = mockResponse();
    const fakeUploadOut = await mw.handle(
      {
        ip: '198.51.100.3',
        method: 'GET',
        url: '/pricing',
        headers: { 'content-type': 'multipart/form-data', 'user-agent': 'GPTBot/1.0' },
      },
      fakeUploadRes,
    );
    expect(fakeUploadOut).toBeNull();
    expect(fakeUploadRes.statusCode).toBe(403);
  });

  it('fails open and emits circuit_open when detection errors exceed threshold', async () => {
    const events: string[] = [];
    const mw = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      debugHeaders: true,
      circuitBreaker: { errorThreshold: 0.5, minRequests: 2, cooldownMs: 60_000 },
    });
    mw.on('circuit_open', () => events.push('open'));

    // Force failure inside evaluate
    mw.phantomwall.evaluate = async () => {
      throw new Error('simulated chaos error');
    };

    const r1 = mockResponse();
    await mw.handle({ ip: '198.51.100.10', method: 'GET', url: '/', headers: {} }, r1);
    expect(r1.headers['x-phantomwall-bypass']).toBe('detection_error');

    const r2 = mockResponse();
    await mw.handle({ ip: '198.51.100.10', method: 'GET', url: '/', headers: {} }, r2);
    expect(events).toContain('open');

    const r3 = mockResponse();
    await mw.handle({ ip: '198.51.100.10', method: 'GET', url: '/', headers: {} }, r3);
    expect(r3.headers['x-phantomwall-bypass']).toBe('circuit_breaker');
  });

  it('suppresses diagnostic headers by default (OpSec mode)', async () => {
    const mw = new PhantomwallMiddleware({ config: { logging: { level: 'silent' } } });
    const res = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.30',
        method: 'GET',
        url: '/',
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
          'accept-language': 'en-US',
          'accept-encoding': 'gzip',
          'sec-fetch-mode': 'navigate',
        },
      },
      res,
    );
    expect(res.headers['x-phantomwall-session']).toBeUndefined();
    expect(res.headers['x-phantomwall-action']).toBeUndefined();
    expect(res.headers['x-phantomwall-seo']).toBeUndefined();
    expect(res.headers['set-cookie']).toContain('__phantomwall_sid=');
  });

  it('completes /__phantomwall/init -> /__phantomwall/poi/verify and rejects replay', async () => {
    const mw = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      poiSecret: 'integration-secret',
      poiDifficulty: 1,
    });

    const initRes = mockResponse();
    await mw.handle(
      { ip: '198.51.100.40', method: 'POST', url: '/__phantomwall/init', headers: { 'user-agent': 'Mozilla/5.0' } },
      initRes,
    );
    expect(initRes.statusCode).toBe(200);
    const { sessionId, challenge } = JSON.parse(initRes.body) as {
      sessionId: string;
      challenge: { id: string; nonce: string; difficulty: number; signature: string };
    };
    const cookie = `__phantomwall_sid=${sessionId}`;

    // Solve PoW for difficulty 1
    let counter = 0;
    const crypto = await import('crypto');
    while (!crypto.createHash('sha256').update(`${challenge.nonce}:${counter}`).digest('hex').startsWith('0')) {
      counter++;
    }

    const verifyOk = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.40',
        method: 'POST',
        url: '/__phantomwall/poi/verify',
        headers: { cookie },
        body: { challenge, counter },
      },
      verifyOk,
    );
    expect(verifyOk.statusCode).toBe(200);
    expect(verifyOk.headers['set-cookie']).toContain('__phantomwall_poi=');

    // Replay of the exact same challenge must be rejected
    const verifyReplay = mockResponse();
    await mw.handle(
      {
        ip: '198.51.100.40',
        method: 'POST',
        url: '/__phantomwall/poi/verify',
        headers: { cookie },
        body: { challenge, counter },
      },
      verifyReplay,
    );
    expect(verifyReplay.statusCode).toBe(403);
    expect(JSON.parse(verifyReplay.body).error).toBe('replayed');
  });

  it('emits threat & block events and rejects invalid startup config', async () => {
    expect(() => new PhantomwallMiddleware({ detectionTimeoutMs: -5 })).toThrow();

    const emitted: string[] = [];
    const mw = new PhantomwallMiddleware({ config: { logging: { level: 'silent' } } });
    mw.on('threat', () => emitted.push('threat'));
    mw.on('block', () => emitted.push('block'));

    await mw.handle(
      { ip: '198.51.100.20', method: 'GET', url: '/', headers: { 'user-agent': 'GPTBot/1.0' } },
      mockResponse(),
    );
    expect(emitted).toContain('threat');
    expect(emitted).toContain('block');
  });

  it('hydrates and persists sessions through unified SessionStore across instances', async () => {
    const { InMemorySessionStore } = await import('../store/session-store');
    const sharedStore = new InMemorySessionStore<unknown>();

    const mwA = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      sessionStore: sharedStore,
    });
    const mwB = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      sessionStore: sharedStore,
    });

    const resA = mockResponse();
    const evalA = await mwA.handle(
      {
        ip: '198.51.100.60',
        method: 'GET',
        url: '/start',
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
          'accept-language': 'en-US',
          'accept-encoding': 'gzip',
          'sec-fetch-mode': 'navigate',
        },
      },
      resA,
    );
    expect(evalA).not.toBeNull();
    const sid = evalA!.session.id;
    expect(await sharedStore.has(sid)).toBe(true);

    // Instance B has empty local memory but hydrates session from sharedStore
    expect(mwB.phantomwall.getSession(sid)).toBeUndefined();
    const resB = mockResponse();
    const proofOut = await mwB.handle(
      {
        ip: '198.51.100.60',
        method: 'POST',
        url: '/__phantomwall/proof',
        headers: { cookie: `__phantomwall_sid=${sid}` },
        body: { type: 'mouse', hash: 'h1', data: { x: 10, y: 20 } },
      },
      resB,
    );
    expect(proofOut).toBeNull();
    expect(resB.statusCode).toBe(204);
    expect(mwB.phantomwall.getSession(sid)?.interactionProofs).toHaveLength(1);
  });

  it('supports dryRun shadow mode without blocking or mutating HTML', async () => {
    const shadows: Array<Record<string, unknown>> = [];
    const mw = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      dryRun: true,
      debugHeaders: true,
    });
    mw.on('shadow_decision', (payload) => shadows.push(payload));

    const res = mockResponse();
    const result = await mw.handle(
      { ip: '198.51.100.70', method: 'GET', url: '/pricing', headers: { 'user-agent': 'GPTBot/1.0' } },
      res,
    );
    expect(result).not.toBeNull();
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-phantomwall-shadow']).toBe('block');
    expect(shadows).toHaveLength(1);
    expect(shadows[0]?.wouldAction).toBe('block');

    const raw = '<html><body><p class="price">$99</p></body></html>';
    const transformed = await mw.transformHtml(raw, result!, '/pricing');
    expect(transformed).toBe(raw);
  });

  it('enforces per-route fail-closed policy (503) and records OTel stages/metrics', async () => {
    const stages: string[] = [];
    let metricsRecorded = 0;

    const mw = new PhantomwallMiddleware({
      config: {
        mode: 'hybrid',
        seo: { allowVerifiedSearchBots: true, verifyViaDNS: false, verifyViaASN: true, allowedBotPatterns: ['googlebot'] },
        logging: { level: 'silent' },
      },
      routeFailPolicies: [{ match: '/checkout/*', policy: 'closed' }],
      otel: {
        async traceStage(stage, _attrs, fn) {
          stages.push(stage);
          return await fn();
        },
        recordMetrics() {
          metricsRecorded++;
        },
      },
    });

    // Normal SEO verification + detection triggers OTel hooks
    await mw.handle(
      {
        ip: '66.249.66.1',
        method: 'GET',
        url: '/blog/post',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      },
      mockResponse(),
    );
    expect(stages).toContain('seo_verify');
    expect(stages).toContain('detection');
    expect(metricsRecorded).toBe(1);

    // Force failure: /checkout/* fails closed (503), /public fails open (200)
    mw.phantomwall.evaluate = async () => {
      throw new Error('boom');
    };

    const checkoutRes = mockResponse();
    await mw.handle({ ip: '198.51.100.80', method: 'POST', url: '/checkout/pay', headers: {} }, checkoutRes);
    expect(checkoutRes.statusCode).toBe(503);

    const publicRes = mockResponse();
    await mw.handle({ ip: '198.51.100.81', method: 'GET', url: '/public', headers: {} }, publicRes);
    expect(publicRes.statusCode).toBe(200);
  });
});

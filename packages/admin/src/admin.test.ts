import { describe, it, expect, vi } from 'vitest';
import {
  AnalyticsEngine,
  AdminRouter,
  WebhookDispatcher,
  verifyWebhookSignature,
} from './index';

describe('@phantomwall/admin', () => {
  it('AnalyticsEngine hashes IPs for GDPR, computes summary, exports CSV/JSON, and erases subjects', () => {
    const analytics = new AnalyticsEngine({ retentionMs: 86_400_000 });
    const now = Date.now();

    analytics.recordEvent({
      sessionId: 's1',
      ip: '203.0.113.10',
      url: '/pricing',
      action: 'block',
      score: 95,
      category: 'ai_scraper',
      signals: ['fingerprint:known_bot:ai_scraper'],
      timestamp: now,
    });
    analytics.recordEvent({
      sessionId: 's2',
      ip: '198.51.100.5',
      url: '/',
      action: 'allow',
      score: 5,
      category: 'human',
      signals: [],
      timestamp: now,
    });
    // Expired event (2 days old) should be pruned
    analytics.recordEvent({
      sessionId: 'old',
      ip: '192.0.2.1',
      url: '/old',
      action: 'block',
      score: 99,
      category: 'ai_scraper',
      signals: [],
      timestamp: now - 2 * 86_400_000,
    });

    const summary = analytics.getSummary();
    expect(summary.totalRequests).toBe(2);
    expect(summary.bots).toBe(1);
    expect(summary.humans).toBe(1);
    expect(summary.topBlockedIps[0]!.key).not.toBe('203.0.113.10'); // hashed!
    expect(summary.effectivenessScore).toBe(100);

    analytics.reportFalsePositive({ sessionId: 's1', url: '/pricing', reason: 'test' });
    expect(analytics.getSummary().falsePositiveRate).toBe(0.5);

    const csv = analytics.exportAnalytics('csv');
    expect(csv).toContain('id,timestamp,sessionId,ipKey,url,action,score,category,signals');
    expect(csv).toContain('/pricing');

    const deleted = analytics.deleteSubjectData('203.0.113.10');
    expect(deleted).toBe(1);
    expect(analytics.getSummary().bots).toBe(0);
  });

  it('WebhookDispatcher signs payloads, formats Slack/Discord/PagerDuty, retries, and dead-letters', async () => {
    const captured: Array<{ url: string; body: string; sig: string }> = [];
    let calls = 0;

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls++;
      const body = String(init?.body ?? '');
      const headers = init?.headers as Record<string, string>;
      captured.push({ url: String(url), body, sig: headers['X-Phantomwall-Signature'] ?? '' });
      if (String(url).includes('fail')) {
        return new Response('err', { status: 500 });
      }
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const dispatcher = new WebhookDispatcher(
      [
        { id: 'w1', url: 'https://hooks.example.com/slack', type: 'slack', secret: 'sec1', events: ['block'] },
        { id: 'w2', url: 'https://hooks.example.com/fail', type: 'pagerduty', secret: 'sec2', events: ['block'], routingKey: 'rk' },
      ],
      { retryDelaysMs: [0, 0], fetchFn: mockFetch },
    );

    const res = await dispatcher.dispatch({
      event: 'block',
      timestamp: new Date().toISOString(),
      sessionId: 's-block-1',
      threatLevel: 'critical',
      details: { score: 98 },
    });

    expect(res).toEqual({ delivered: 1, failed: 1 });
    expect(calls).toBe(4); // 1 success + 3 failed attempts
    expect(verifyWebhookSignature('sec1', captured[0]!.body, captured[0]!.sig)).toBe(true);
    expect(JSON.parse(captured[0]!.body)).toHaveProperty('text');
    expect(JSON.parse(captured[1]!.body)).toHaveProperty('routing_key', 'rk');
    expect(dispatcher.getDeadLetters()).toHaveLength(1);
  });

  it('AdminRouter enforces auth and serves REST, watermark, poison, GDPR, and stream APIs', () => {
    const analytics = new AnalyticsEngine();
    analytics.recordWatermarkHit({ sessionId: 's1', confidence: 0.9, source: 'dump.txt', samplePreview: 'abc' });
    analytics.recordPoisonEvent({ sessionId: 's1', strategies: ['numeric', 'temporal'], originalHash: 'a', poisonedHash: 'b' });

    const router = new AdminRouter({
      apiKey: 'admin-key-123',
      analytics,
      getSessions: () => [{ id: 's1', score: 82, requestCount: 4 }],
      getSession: (id) => (id === 's1' ? { id: 's1', score: 82, requestCount: 4 } : undefined),
      getConfig: () => ({ mode: 'hybrid' }),
    });

    const authHeaders = { authorization: 'Bearer admin-key-123' };

    expect(router.handle({ method: 'GET', url: '/__phantomwall/admin/sessions', headers: {} })?.statusCode).toBe(401);
    expect(router.handle({ method: 'GET', url: '/__phantomwall/admin/sessions', headers: authHeaders })?.statusCode).toBe(200);
    expect(router.handle({ method: 'GET', url: '/__phantomwall/admin/sessions/s1', headers: authHeaders })?.statusCode).toBe(200);
    expect(router.handle({ method: 'GET', url: '/__phantomwall/admin/sessions/missing', headers: authHeaders })?.statusCode).toBe(404);

    // Allowlist CRUD
    const created = router.handle({
      method: 'POST',
      url: '/__phantomwall/admin/allowlist',
      headers: authHeaders,
      body: { type: 'ip', value: '10.0.0.1', reason: 'office' },
    })!;
    expect(created.statusCode).toBe(201);
    const { id } = JSON.parse(created.body) as { id: string };
    expect(router.handle({ method: 'DELETE', url: `/__phantomwall/admin/allowlist/${id}`, headers: authHeaders })?.statusCode).toBe(200);

    // Phase 3.4 endpoints
    const wm = router.handle({ method: 'GET', url: '/__phantomwall/admin/watermarks', headers: authHeaders })!;
    expect(JSON.parse(wm.body).hits).toHaveLength(1);
    const poison = router.handle({ method: 'GET', url: '/__phantomwall/admin/poison', headers: authHeaders })!;
    expect(JSON.parse(poison.body).totalPoisoned).toBe(1);

    // Live broadcast stream
    const seen: unknown[] = [];
    const unsub = router.subscribeStream((ev) => seen.push(ev));
    router.broadcast({ type: 'block', sessionId: 's1' });
    unsub();
    expect(seen).toHaveLength(1);

    // GDPR delete
    const gdpr = router.handle({ method: 'DELETE', url: '/__phantomwall/admin/gdpr/s1', headers: authHeaders })!;
    expect(JSON.parse(gdpr.body).deletedCount).toBe(2);
  });
});

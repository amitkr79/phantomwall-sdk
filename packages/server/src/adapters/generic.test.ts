import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { genericPhantomwall } from './generic';

describe('genericPhantomwall (real Node http server)', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const handler = genericPhantomwall({
      config: { logging: { level: 'silent' } },
      enableMetricsEndpoint: true,
    });

    server = createServer(async (req, res) => {
      const proceed = await handler(req, res);
      if (!proceed) return;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h1>Hello Real HTTP</h1></body></html>');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('blocks known AI crawler (GPTBot) over real HTTP with 403', async () => {
    const res = await fetch(`${baseUrl}/products`, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.0)' },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toContain('__phantomwall_sid=');
  });

  it('serves downstream response for normal browser headers', async () => {
    const res = await fetch(`${baseUrl}/`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
        'accept-language': 'en-US,en;q=0.9',
        'accept-encoding': 'gzip, deflate, br',
        'sec-fetch-mode': 'navigate',
      },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Hello Real HTTP');
  });

  it('serves /__phantomwall/health and /__phantomwall/metrics over real HTTP', async () => {
    const health = await fetch(`${baseUrl}/__phantomwall/health`);
    expect(health.status).toBe(200);
    const json = (await health.json()) as { status: string; activeSessions: number };
    expect(json.status).toBe('ok');
    expect(json.activeSessions).toBeGreaterThanOrEqual(1);

    const metrics = await fetch(`${baseUrl}/__phantomwall/metrics`);
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('phantomwall_requests_total');
  });
});

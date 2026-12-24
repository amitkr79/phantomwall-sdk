import { EdgePhantomwall, type EdgeConfig } from '../index';

/**
 * Cloudflare Workers handler using Web Standards Request/Response.
 * Pass a KV-backed EdgeSessionStore for global session tracking.
 */
export function createCloudflareWorkerHandler(config?: EdgeConfig) {
  const engine = new EdgePhantomwall(config);

  return {
    async fetch(request: Request, next?: () => Promise<Response>): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === '/__phantomwall/health') {
        return new Response(JSON.stringify({ status: 'ok', runtime: 'cloudflare-workers' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const assessment = await engine.evaluateRequest(request);
      if (assessment.action === 'block') {
        return new Response('Forbidden', { status: 403, headers: assessment.headers });
      }

      const upstream = next ? await next() : new Response('OK', { status: 200 });
      const headers = new Headers(upstream.headers);
      for (const [k, v] of Object.entries(assessment.headers)) headers.set(k, v);
      return new Response(upstream.body, { status: upstream.status, headers });
    },
  };
}

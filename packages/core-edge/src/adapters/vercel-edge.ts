import { EdgePhantomwall, type EdgeConfig } from '../index';

/**
 * Vercel Edge Functions / Next.js Edge Middleware adapter.
 */
export function createVercelEdgeMiddleware(config?: EdgeConfig) {
  const engine = new EdgePhantomwall(config);

  return async function middleware(request: Request): Promise<Response> {
    const assessment = await engine.evaluateRequest(request);
    if (assessment.action === 'block') {
      return new Response('Forbidden', { status: 403, headers: assessment.headers });
    }
    const headers = new Headers(assessment.headers);
    headers.set('x-middleware-next', '1');
    return new Response(null, { status: 200, headers });
  };
}

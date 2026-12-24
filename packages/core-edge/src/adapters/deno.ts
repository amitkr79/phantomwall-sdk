import { EdgePhantomwall, type EdgeConfig } from '../index';

/**
 * Deno Deploy adapter using Web standard Request/Response.
 */
export function createDenoHandler(
  next: (req: Request) => Promise<Response> | Response,
  config?: EdgeConfig,
) {
  const engine = new EdgePhantomwall(config);

  return async function handle(request: Request): Promise<Response> {
    const assessment = await engine.evaluateRequest(request);
    if (assessment.action === 'block') {
      return new Response('Forbidden', { status: 403, headers: assessment.headers });
    }
    const resp = await next(request);
    const headers = new Headers(resp.headers);
    for (const [k, v] of Object.entries(assessment.headers)) headers.set(k, v);
    return new Response(resp.body, { status: resp.status, headers });
  };
}

import type { IncomingMessage, ServerResponse } from 'http';
import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

export function genericPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '') ||
      (req.socket.remoteAddress ?? '0.0.0.0');

    const normalized: NormalizedRequest = {
      ip,
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      headers: req.headers as Record<string, string | string[] | undefined>,
      socket: req.socket as NormalizedRequest['socket'],
    };

    const normalizedRes: NormalizedResponse = {
      get statusCode() { return res.statusCode; },
      set statusCode(code: number) { res.statusCode = code; },
      setHeader(name: string, value: string) { res.setHeader(name, value); },
      getHeader(name: string) {
        const v = res.getHeader(name);
        return typeof v === 'string' ? v : undefined;
      },
      end(body?: string) { res.end(body); },
    };

    const result = await mw.handle(normalized, normalizedRes);

    if (!result) {
      // Already responded (blocked, rate-limited, or internal endpoint)
      return false;
    }

    // Stash for downstream handlers
    (req as unknown as Record<string, unknown>).__phantomwall = result;
    return true;
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

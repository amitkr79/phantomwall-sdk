import type { IncomingMessage, ServerResponse } from 'http';
import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

type NextFunction = (err?: unknown) => void;

export function expressPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return async function phantomwallMiddleware(
    req: IncomingMessage & { ip?: string },
    res: ServerResponse,
    next: NextFunction,
  ): Promise<void> {
    const normalized = normalizeExpressReq(req);
    const normalizedRes = normalizeExpressRes(res);

    try {
      const result = await mw.handle(normalized, normalizedRes);
      if (!result) return; // already responded (block / rate-limit / internal endpoint)

      // Stash result for downstream use
      (req as unknown as Record<string, unknown>).__phantomwall = result;

      // Intercept HTML responses to inject transforms
      const originalEnd = res.end.bind(res);
      res.end = function patchedEnd(
        chunk?: unknown,
        encodingOrCb?: BufferEncoding | (() => void),
        cb?: () => void,
      ): ServerResponse {
        const contentType = res.getHeader('content-type');
        if (
          typeof contentType === 'string' &&
          contentType.includes('text/html') &&
          typeof chunk === 'string'
        ) {
          const htmlChunk = chunk;
          mw.transformHtml(htmlChunk, result).then(
            (transformed) => originalEnd(transformed, encodingOrCb as BufferEncoding, cb),
            () => originalEnd(htmlChunk, encodingOrCb as BufferEncoding, cb),
          );
          return res;
        }
        return originalEnd(chunk, encodingOrCb as BufferEncoding, cb);
      } as typeof res.end;

      next();
    } catch (err) {
      next(err);
    }
  };
}

function normalizeExpressReq(
  req: IncomingMessage & { ip?: string },
): NormalizedRequest {
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = req.ip ?? (forwardedIp || req.socket.remoteAddress || '0.0.0.0');

  return {
    ip,
    method: req.method ?? 'GET',
    url: req.url ?? '/',
    headers: req.headers as Record<string, string | string[] | undefined>,
    socket: req.socket as NormalizedRequest['socket'],
  };
}

function normalizeExpressRes(res: ServerResponse): NormalizedResponse {
  return {
    get statusCode() { return res.statusCode; },
    set statusCode(code: number) { res.statusCode = code; },
    setHeader(name: string, value: string) { res.setHeader(name, value); },
    getHeader(name: string) {
      const v = res.getHeader(name);
      return typeof v === 'string' ? v : undefined;
    },
    end(body?: string) { res.end(body); },
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

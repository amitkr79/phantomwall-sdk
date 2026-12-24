import type { IncomingMessage, ServerResponse } from 'http';
import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

export interface H3Event {
  node: {
    req: IncomingMessage & { ip?: string };
    res: ServerResponse;
  };
  path: string;
  method: string;
  headers: Headers;
  context: Record<string, unknown>;
  _handled?: boolean;
}

export function h3Phantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return async function phantomwallEventHandler(
    event: H3Event,
  ): Promise<string | void> {
    const normalized = normalizeH3Req(event);
    const normalizedRes = normalizeH3Res(event);

    const result = await mw.handle(normalized, normalizedRes);
    if (!result) {
      event._handled = true;
      return;
    }

    event.context.phantomwall = result;

    const originalEnd = event.node.res.end.bind(event.node.res);
    event.node.res.end = function patchedEnd(
      chunk?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void,
    ): ServerResponse {
      const contentType = event.node.res.getHeader('content-type');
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
        return event.node.res;
      }
      return originalEnd(chunk, encodingOrCb as BufferEncoding, cb);
    } as typeof event.node.res.end;
  };
}

function normalizeH3Req(event: H3Event): NormalizedRequest {
  const req = event.node.req;
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = req.ip ?? (forwardedIp || req.socket?.remoteAddress) ?? '0.0.0.0';

  return {
    ip,
    method: event.method ?? req.method ?? 'GET',
    url: event.path ?? req.url ?? '/',
    headers: req.headers as Record<string, string | string[] | undefined>,
    socket: req.socket as NormalizedRequest['socket'],
  };
}

function normalizeH3Res(event: H3Event): NormalizedResponse {
  const res = event.node.res;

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

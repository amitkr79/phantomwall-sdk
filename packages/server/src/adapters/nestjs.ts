import type { IncomingMessage, ServerResponse } from 'http';
import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface ExecutionContext {
  switchToHttp(): HttpArgumentsHost;
  getType(): string;
}

interface HttpArgumentsHost {
  getRequest<T = IncomingMessage>(): T;
  getResponse<T = ServerResponse>(): T;
  getNext<T = () => void>(): T;
}

interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>;
}

interface CallHandler {
  handle(): Observable<unknown>;
}

interface Observable<T> {
  pipe(...operators: Array<OperatorFunction<unknown, unknown>>): Observable<T>;
}

interface OperatorFunction<T, R> {
  (source: Observable<T>): Observable<R>;
}

interface NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown>;
}

function normalizeNodeReq(req: IncomingMessage & { ip?: string }): NormalizedRequest {
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = req.ip ?? (forwardedIp || req.socket?.remoteAddress) ?? '0.0.0.0';

  return {
    ip,
    method: req.method ?? 'GET',
    url: req.url ?? '/',
    headers: req.headers as Record<string, string | string[] | undefined>,
    socket: req.socket as NormalizedRequest['socket'],
  };
}

function normalizeNodeRes(res: ServerResponse): NormalizedResponse {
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

export function createPhantomwallGuard(
  options?: PhantomwallMiddlewareOptions,
): CanActivate & { middleware: PhantomwallMiddleware } {
  const mw = new PhantomwallMiddleware(options);

  return {
    middleware: mw,

    async canActivate(context: ExecutionContext): Promise<boolean> {
      if (context.getType() !== 'http') return true;

      const http = context.switchToHttp();
      const req = http.getRequest<IncomingMessage & { ip?: string; __phantomwall?: unknown }>();
      const res = http.getResponse<ServerResponse>();

      const normalized = normalizeNodeReq(req);
      const normalizedRes = normalizeNodeRes(res);

      const result = await mw.handle(normalized, normalizedRes);
      if (!result) return false;

      req.__phantomwall = result;
      return true;
    },
  };
}

export function createPhantomwallInterceptor(
  options?: PhantomwallMiddlewareOptions,
): NestInterceptor & { middleware: PhantomwallMiddleware } {
  const mw = new PhantomwallMiddleware(options);

  return {
    middleware: mw,

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
      if (context.getType() !== 'http') return next.handle();

      const http = context.switchToHttp();
      const req = http.getRequest<IncomingMessage & { __phantomwall?: unknown }>();
      const res = http.getResponse<ServerResponse>();

      const result = req.__phantomwall;
      if (!result) return next.handle();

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
          mw.transformHtml(htmlChunk, result as Parameters<typeof mw.transformHtml>[1]).then(
            (transformed) => originalEnd(transformed, encodingOrCb as BufferEncoding, cb),
            () => originalEnd(htmlChunk, encodingOrCb as BufferEncoding, cb),
          );
          return res;
        }
        return originalEnd(chunk, encodingOrCb as BufferEncoding, cb);
      } as typeof res.end;

      return next.handle();
    },
  };
}

export function phantomwallNestModule(options?: PhantomwallMiddlewareOptions): {
  guard: CanActivate & { middleware: PhantomwallMiddleware };
  interceptor: NestInterceptor & { middleware: PhantomwallMiddleware };
} {
  const mw = new PhantomwallMiddleware(options);

  const guard = createPhantomwallGuard(options);
  const interceptor = createPhantomwallInterceptor(options);

  // Share the same middleware instance
  (guard as { middleware: PhantomwallMiddleware }).middleware = mw;
  (interceptor as { middleware: PhantomwallMiddleware }).middleware = mw;

  return { guard, interceptor };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

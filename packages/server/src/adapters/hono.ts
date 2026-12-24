import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface HonoContext {
  req: {
    raw: Request;
    header(name: string): string | undefined;
    method: string;
    url: string;
    path: string;
  };
  header(name: string, value: string): void;
  status(code: number): void;
  body(data: string): Response;
  res: Response | undefined;
  set(key: string, value: unknown): void;
  get(key: string): unknown;
}

type HonoNext = () => Promise<void>;

export function honoPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return async function phantomwallMiddleware(
    c: HonoContext,
    next: HonoNext,
  ): Promise<Response | void> {
    const normalized = normalizeHonoReq(c);
    const normalizedRes = normalizeHonoRes(c);

    const result = await mw.handle(normalized, normalizedRes);
    if (!result) return;

    c.set('phantomwall', result);

    await next();

    if (c.res) {
      const contentType = c.res.headers.get('content-type');
      if (
        typeof contentType === 'string' &&
        contentType.includes('text/html')
      ) {
        const body = await c.res.text();
        const transformed = await mw.transformHtml(body, result);
        c.res = new Response(transformed, {
          status: c.res.status,
          statusText: c.res.statusText,
          headers: c.res.headers,
        });
      }
    }
  };
}

function normalizeHonoReq(c: HonoContext): NormalizedRequest {
  const forwarded = c.req.header('x-forwarded-for');
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = forwardedIp || '0.0.0.0';

  const headers: Record<string, string | undefined> = {};
  c.req.raw.headers.forEach((value: string, key: string) => {
    headers[key] = value;
  });

  return {
    ip,
    method: c.req.method,
    url: c.req.path,
    headers,
  };
}

function normalizeHonoRes(c: HonoContext): NormalizedResponse {
  let statusCode = 200;
  const responseHeaders = new Map<string, string>();

  return {
    get statusCode() { return statusCode; },
    set statusCode(code: number) {
      statusCode = code;
      c.status(code);
    },
    setHeader(name: string, value: string) {
      responseHeaders.set(name, value);
      c.header(name, value);
    },
    getHeader(name: string) {
      return responseHeaders.get(name);
    },
    end(body?: string) {
      c.status(statusCode);
      c.body(body ?? '');
    },
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface KoaContext {
  ip: string;
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  req: { socket?: NormalizedRequest['socket'] };
  status: number;
  set(name: string, value: string): void;
  get(name: string): string;
  body: unknown;
  state: Record<string, unknown>;
}

type KoaNext = () => Promise<void>;

export function koaPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return async function phantomwallMiddleware(ctx: KoaContext, next: KoaNext): Promise<void> {
    const normalized: NormalizedRequest = {
      ip: ctx.ip,
      method: ctx.method,
      url: ctx.url,
      headers: ctx.headers,
      socket: ctx.req.socket,
    };

    let responded = false;
    const normalizedRes: NormalizedResponse = {
      get statusCode() { return ctx.status; },
      set statusCode(code: number) { ctx.status = code; },
      setHeader(name: string, value: string) { ctx.set(name, value); },
      getHeader(name: string) { return ctx.get(name); },
      end(body?: string) { ctx.body = body; responded = true; },
    };

    const result = await mw.handle(normalized, normalizedRes);
    if (!result || responded) return;

    ctx.state.phantomwall = result;
    await next();

    // Transform HTML responses
    if (typeof ctx.body === 'string') {
      const contentType = ctx.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        ctx.body = await mw.transformHtml(ctx.body, result);
      }
    }
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

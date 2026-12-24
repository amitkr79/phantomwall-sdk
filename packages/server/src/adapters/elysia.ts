import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface ElysiaContext {
  request: Request;
  set: {
    status?: number;
    headers: Record<string, string>;
  };
  store: Record<string, unknown>;
  path: string;
}

interface ElysiaApp {
  onBeforeHandle(handler: (context: ElysiaContext) => Promise<string | void> | string | void): ElysiaApp;
  onAfterHandle(handler: (context: ElysiaContext & { response: Response | string }) => Promise<Response | string | void> | Response | string | void): ElysiaApp;
}

export function elysiaPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return function plugin(app: ElysiaApp): ElysiaApp {
    return app
      .onBeforeHandle(async (context: ElysiaContext) => {
        const normalized = normalizeElysiaReq(context);
        const capturedHeaders = new Map<string, string>();
        let blocked = false;
        let blockStatus = 200;
        let endBody: string | undefined;

        const normalizedRes: NormalizedResponse = {
          get statusCode() { return blockStatus; },
          set statusCode(code: number) { blockStatus = code; },
          setHeader(name: string, value: string) {
            capturedHeaders.set(name, value);
          },
          getHeader(name: string) {
            return capturedHeaders.get(name);
          },
          end(body?: string) {
            blocked = true;
            endBody = body;
          },
        };

        const result = await mw.handle(normalized, normalizedRes);

        capturedHeaders.forEach((v, k) => {
          context.set.headers[k] = v;
        });

        if (!result) {
          if (blocked) {
            context.set.status = blockStatus;
            return endBody ?? '';
          }
          return;
        }

        context.store.phantomwall = result;
        context.store.__phantomwallMw = mw;
      })
      .onAfterHandle(async (context: ElysiaContext & { response: Response | string }) => {
        const result = context.store.phantomwall;
        const middleware = context.store.__phantomwallMw;
        if (!result || !middleware) return;

        const typedMw = middleware as PhantomwallMiddleware;
        const typedResult = result as Parameters<typeof typedMw.transformHtml>[1];

        if (typeof context.response === 'string') {
          return await typedMw.transformHtml(context.response, typedResult);
        }

        if (context.response instanceof Response) {
          const contentType = context.response.headers.get('content-type');
          if (
            typeof contentType === 'string' &&
            contentType.includes('text/html')
          ) {
            const body = await context.response.text();
            const transformed = await typedMw.transformHtml(body, typedResult);
            return new Response(transformed, {
              status: context.response.status,
              statusText: context.response.statusText,
              headers: context.response.headers,
            });
          }
        }
      });
  };
}

function normalizeElysiaReq(context: ElysiaContext): NormalizedRequest {
  const forwarded = context.request.headers.get('x-forwarded-for');
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = forwardedIp || '0.0.0.0';

  const headers: Record<string, string | undefined> = {};
  context.request.headers.forEach((value: string, key: string) => {
    headers[key] = value;
  });

  return {
    ip,
    method: context.request.method,
    url: context.path,
    headers,
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

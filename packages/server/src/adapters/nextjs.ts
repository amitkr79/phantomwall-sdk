import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface NextRequest {
  ip?: string;
  method: string;
  url: string;
  nextUrl: { pathname: string };
  headers: Headers;
  cookies: { get(name: string): { value: string } | undefined };
}

interface NextResponseInit {
  status?: number;
  headers?: Record<string, string>;
}

interface NextResponseStatic {
  next(init?: { headers?: Headers }): NextJsResponse;
  json(body: unknown, init?: NextResponseInit): NextJsResponse;
  rewrite(url: string | URL, init?: NextResponseInit): NextJsResponse;
}

interface NextJsResponse {
  headers: Headers;
  status: number;
}

export function nextjsPhantomwall(
  options?: PhantomwallMiddlewareOptions,
  NextResponse?: NextResponseStatic,
) {
  const mw = new PhantomwallMiddleware(options);

  return async function phantomwallMiddleware(
    request: NextRequest,
  ): Promise<NextJsResponse | undefined> {
    if (!NextResponse) {
      throw new Error(
        'NextResponse must be passed to nextjsPhantomwall: nextjsPhantomwall(options, NextResponse)',
      );
    }

    const normalized = normalizeNextReq(request);
    const capturedHeaders = new Map<string, string>();
    let blocked = false;
    let endBody: string | undefined;

    const normalizedRes: NormalizedResponse = {
      statusCode: 200,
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

    if (!result) {
      if (blocked) {
        const status = normalizedRes.statusCode;
        const headers: Record<string, string> = {};
        capturedHeaders.forEach((v, k) => { headers[k] = v; });
        return NextResponse.json(
          { error: endBody ?? 'Forbidden' },
          { status, headers },
        );
      }
      return undefined;
    }

    const responseHeaders = new Headers();
    capturedHeaders.forEach((v, k) => { responseHeaders.set(k, v); });
    responseHeaders.set('x-phantomwall-action', result.assessment.decision.action);
    responseHeaders.set('x-phantomwall-session', result.session.id);

    return NextResponse.next({ headers: responseHeaders });
  };
}

export function withPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return function wrapHandler<
    TReq extends NextRequest,
    TResponse extends { text(): Promise<string>; status: number; headers: Headers },
  >(
    handler: (req: TReq) => Promise<TResponse> | TResponse,
  ) {
    return async function phantomwallWrapped(req: TReq): Promise<TResponse> {
      const normalized = normalizeNextReq(req);
      const capturedHeaders = new Map<string, string>();
      let blocked = false;
      let endBody: string | undefined;

      const normalizedRes: NormalizedResponse = {
        statusCode: 200,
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

      if (!result) {
        if (blocked) {
          return new Response(endBody ?? 'Forbidden', {
            status: normalizedRes.statusCode,
            headers: Object.fromEntries(capturedHeaders),
          }) as unknown as TResponse;
        }
        return new Response('', { status: normalizedRes.statusCode }) as unknown as TResponse;
      }

      const response = await handler(req);

      const contentType = response.headers.get('content-type');
      if (
        typeof contentType === 'string' &&
        contentType.includes('text/html')
      ) {
        const body = await response.text();
        const transformed = await mw.transformHtml(body, result);
        const newHeaders = new Headers(response.headers);
        capturedHeaders.forEach((v, k) => { newHeaders.set(k, v); });
        return new Response(transformed, {
          status: response.status,
          headers: newHeaders,
        }) as unknown as TResponse;
      }

      capturedHeaders.forEach((v, k) => { response.headers.set(k, v); });
      return response;
    };
  };
}

function normalizeNextReq(request: NextRequest): NormalizedRequest {
  const forwarded = request.headers.get('x-forwarded-for');
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]!.trim() : '';
  const ip = request.ip ?? (forwardedIp || '0.0.0.0');

  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((value: string, key: string) => {
    headers[key] = value;
  });

  return {
    ip,
    method: request.method,
    url: request.nextUrl.pathname,
    headers,
  };
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

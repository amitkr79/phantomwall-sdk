import {
  PhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type NormalizedRequest,
  type NormalizedResponse,
} from '../middleware/phantomwall-middleware';

interface FastifyRequest {
  ip: string;
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  raw: { socket?: NormalizedRequest['socket'] };
}

interface FastifyReply {
  statusCode: number;
  header(name: string, value: string): FastifyReply;
  getHeader(name: string): string | undefined;
  send(payload?: string): FastifyReply;
  hijack(): void;
}

interface FastifyInstance {
  addHook(
    name: 'onRequest',
    handler: (req: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void) => void,
  ): void;
  decorateRequest(name: string, value: unknown): void;
}

export function fastifyPhantomwall(options?: PhantomwallMiddlewareOptions) {
  const mw = new PhantomwallMiddleware(options);

  return Object.assign(
    function plugin(fastify: FastifyInstance, _opts: unknown, pluginDone: () => void): void {
      fastify.decorateRequest('phantomwall', null);

      fastify.addHook('onRequest', (req, reply, done) => {
        let ended = false;
        const normalized: NormalizedRequest = {
          ip: req.ip,
          method: req.method,
          url: req.url,
          headers: req.headers,
          socket: req.raw.socket,
        };

        const normalizedRes: NormalizedResponse = {
          get statusCode() { return reply.statusCode; },
          set statusCode(code: number) { reply.statusCode = code; },
          setHeader(name: string, value: string) { reply.header(name, value); },
          getHeader(name: string) { return reply.getHeader(name); },
          end(body?: string) {
            ended = true;
            reply.send(body);
          },
        };

        mw.handle(normalized, normalizedRes)
          .then(result => {
            if (ended) return;
            if (result) {
              (req as unknown as Record<string, unknown>).phantomwall = result;
            }
            done();
          })
          .catch(done);
      });

      pluginDone();
    },
    // Equivalent to fastify-plugin: lets the hook apply to routes registered outside this plugin scope.
    { [Symbol.for('skip-override')]: true },
  );
}

export { PhantomwallMiddleware, type PhantomwallMiddlewareOptions };

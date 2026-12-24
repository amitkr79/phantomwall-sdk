export {
  PhantomwallMiddleware,
  createPhantomwallMiddleware,
  type PhantomwallMiddlewareOptions,
  type FailPolicy,
  type RouteFailPolicyRule,
  type OtelHook,
  type NormalizedRequest,
  type NormalizedResponse,
} from './middleware/phantomwall-middleware';

export { extractJA4Fingerprint } from './fingerprint/ja4';
export { verifySearchBot, clearVerificationCache } from './fingerprint/dns-verify';
export { SlidingWindowLimiter } from './ratelimit/sliding-window';

export {
  shapeshiftHtml,
  rewriteCssSelectors,
  computeSelectorSpecificity,
  type ShapeshiftOptions,
  type ShapeshiftManifest,
  type ShapeshiftSourceMap,
  type ShapeshiftResult,
} from './transform/shapeshifter';
export {
  FragmentDeliveryManager,
  calculateAdaptiveShardCount,
  buildFragmentShellHtml,
  solveShardProof,
  type ServerShard,
  type ShardMetadata,
  type DeliverShardResponse,
} from './transform/fragments';
export {
  detectSearchBotClaim,
  verifySearchBotASN,
  verifySearchBotIdentity,
  matchRouteMode,
  generateRobotsTxt,
  type RouteModeRule,
  type SearchBotBypassEvent,
  type RobotsTxtOptions,
} from './seo/hybrid';
export {
  InMemorySessionStore,
  RedisSessionStore,
  withDistributedLock,
  type SessionStore,
  type InMemorySessionStoreOptions,
  type RedisSessionClient,
  type RedisSessionStoreOptions,
  type RedisLockClient,
} from './store/session-store';
export {
  PROOF_TOKEN_COOKIE,
  ChallengeNonceStore,
  createSignedChallenge,
  verifySignedChallenge,
  verifyAndConsumeChallenge,
  verifyPoW,
  issueProofToken,
  verifyProofToken,
  formatProofCookie,
  type SignedPoiChallenge,
  type ChallengeLevel,
} from './poi/challenge';
export {
  AgentKeyRegistry,
  buildSignatureBase,
  signWebBotAuthRequest,
  verifyWebBotAuth,
  type AgentAlgorithm,
  type RegisteredAgent,
  type WebBotAuthRequest,
  type AgentAuthResult,
  type SignWebBotAuthOptions,
} from './auth/web-bot-auth';
export {
  StructuredLogger,
  MetricsRegistry,
  PhantomwallEventBus,
  type LogLevel,
  type LogFormat,
  type StructuredLogEntry,
  type LoggerOptions,
  type PhantomwallEventName,
  type PhantomwallEventListener,
} from './observability/telemetry';
export {
  CircuitBreaker,
  withTimeout,
  validateMiddlewareConfig,
  type CircuitBreakerOptions,
} from './resilience/circuit-breaker';

export { expressPhantomwall } from './adapters/express';
export { fastifyPhantomwall } from './adapters/fastify';
export { koaPhantomwall } from './adapters/koa';
export { genericPhantomwall } from './adapters/generic';
export { honoPhantomwall } from './adapters/hono';
export { nextjsPhantomwall, withPhantomwall } from './adapters/nextjs';
export {
  createPhantomwallGuard,
  createPhantomwallInterceptor,
  phantomwallNestModule,
} from './adapters/nestjs';
export { h3Phantomwall } from './adapters/h3';
export { nuxtPhantomwall } from './adapters/nuxt';
export { elysiaPhantomwall } from './adapters/elysia';

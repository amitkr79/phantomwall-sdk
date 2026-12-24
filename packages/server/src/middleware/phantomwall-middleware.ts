import { createHash, hkdfSync, randomBytes, timingSafeEqual } from 'crypto';
import {
  Phantomwall,
  type PhantomwallConfig,
  type PhantomwallRequest,
  type PhantomwallSession,
  type PhantomwallMiddlewareResult,
  type InteractionProof,
  type ContentMode,
} from '@phantomwall/core';
import { extractJA4Fingerprint } from '../fingerprint/ja4';
import { SlidingWindowLimiter } from '../ratelimit/sliding-window';
import { shapeshiftHtml, type ShapeshiftSourceMap } from '../transform/shapeshifter';
import { FragmentDeliveryManager, buildFragmentShellHtml } from '../transform/fragments';
import {
  PROOF_TOKEN_COOKIE,
  ChallengeNonceStore,
  createSignedChallenge,
  verifyAndConsumeChallenge,
  verifyPoW,
  issueProofToken,
  verifyProofToken,
  formatProofCookie,
  type SignedPoiChallenge,
} from '../poi/challenge';
import {
  AgentKeyRegistry,
  verifyWebBotAuth,
} from '../auth/web-bot-auth';
import {
  detectSearchBotClaim,
  verifySearchBotIdentity,
  matchRouteMode,
  type RouteModeRule,
  type SearchBotBypassEvent,
} from '../seo/hybrid';
import {
  InMemorySessionStore,
  type SessionStore,
} from '../store/session-store';
import {
  StructuredLogger,
  MetricsRegistry,
  PhantomwallEventBus,
  type LogFormat,
  type PhantomwallEventName,
  type PhantomwallEventListener,
} from '../observability/telemetry';
import {
  CircuitBreaker,
  withTimeout,
  validateMiddlewareConfig,
  type CircuitBreakerOptions,
} from '../resilience/circuit-breaker';

const PHANTOMWALL_COOKIE = '__phantomwall_sid';
const CLIENT_SCRIPT_PATH = '/__phantomwall/client.js';
const INIT_ENDPOINT = '/__phantomwall/init';
const POI_VERIFY_ENDPOINT = '/__phantomwall/poi/verify';
const TELEMETRY_ENDPOINT = '/__phantomwall/telemetry';
const PROOF_ENDPOINT = '/__phantomwall/proof';
const SHARD_ENDPOINT = '/__phantomwall/shard';
const VERIFY_ENDPOINT = '/__phantomwall/verify';
const HEALTH_ENDPOINT = '/__phantomwall/health';
const METRICS_ENDPOINT = '/__phantomwall/metrics';
const SDK_VERSION = '0.2.0';
const ALLOWED_PROOF_TYPES = new Set(['scroll', 'mouse', 'focus', 'resize', 'keypress', 'click']);
const MAX_PROOFS_PER_BATCH = 100;
const MAX_POISONED_HASHES = 50_000;

export type FailPolicy = 'open' | 'closed';

export interface RouteFailPolicyRule {
  match: string;
  policy: FailPolicy;
}

/**
 * Minimal structural OpenTelemetry hook compatible with PhantomwallOtelInstrumentation
 * without introducing a runtime dependency on @phantomwall/otel.
 */
export interface OtelHook {
  traceStage?<T>(
    stage: 'detection' | 'scoring' | 'transformation' | 'seo_verify' | 'poi_verify' | 'fragment_deliver',
    attributes: Record<string, string | number | boolean>,
    fn: () => Promise<T> | T,
  ): Promise<T>;
  recordMetrics?(action: string, score: number, latencyMs: number): void;
}

export interface RouteSeverityRule {
  match: string;
  intensity: 'light' | 'medium' | 'heavy';
}

interface WatermarkConstructor {
  WatermarkEngine: new () => {
    encode(text: string, sessionSeed: string, options?: { density?: number }): string;
  };
}

interface PoisonInstance {
  poison(text: string): string;
  poisonHTML(html: string, sessionSeed?: string): string;
  isPoisonedHash?(hash: string): boolean;
}

interface PoisonConstructor {
  PoisonEngine: new (config?: { seed?: string; intensity?: 'light' | 'medium' | 'heavy' }) => PoisonInstance;
}

export interface NormalizedRequest {
  ip: string;
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string | Record<string, unknown>;
  socket?: { encrypted?: boolean; getPeerCertificate?: () => unknown };
}

export interface NormalizedResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  getHeader(name: string): string | undefined;
  end(body?: string): void;
}

export interface PhantomwallMiddlewareOptions {
  config?: Partial<PhantomwallConfig>;
  clientScriptUrl?: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  routeModes?: RouteModeRule[];
  routeSeverities?: RouteSeverityRule[];
  adminToken?: string;
  varyNesting?: boolean;
  shapeshiftDevMode?: boolean;
  fragmentRequireProofsAfter?: number;
  onSearchBotVerified?: (event: SearchBotBypassEvent) => void;
  onShapeshiftSourceMap?: (sessionId: string, sourceMap: ShapeshiftSourceMap) => void;
  /** Optional custom/Redis session store. Defaults to LRU InMemorySessionStore. */
  sessionStore?: SessionStore<unknown>;
  /** Opt-in Prometheus /__phantomwall/metrics endpoint. Defaults to false. */
  enableMetricsEndpoint?: boolean;
  /** Maximum detection pipeline timeout in ms before failing open. Defaults to 10ms. */
  detectionTimeoutMs?: number;
  /** Circuit breaker configuration for error-rate fail-open protection. */
  circuitBreaker?: CircuitBreakerOptions;
  /** Structured logging format ('json' | 'text'). Defaults to 'json'. */
  logFormat?: LogFormat;
  /** Server-only secret used for PoI HMAC signing and HKDF feature key derivation. */
  poiSecret?: string;
  /** Leading-zero hex difficulty for PoI JS challenges. Defaults to 3. */
  poiDifficulty?: number;
  /** Leading-zero hex difficulty for sequential shard proofs. Defaults to 3. */
  fragmentProofDifficulty?: number;
  /** Minimum interval (ms) between sequential shard deliveries. Defaults to 0. */
  fragmentMinIntervalMs?: number;
  /** Opt-in: trust TLS fingerprint headers (x-ja4-hash, cf-ja3-hash, etc.) from a trusted proxy. Defaults to false. */
  trustTlsHeaders?: boolean;
  /** Opt-in: emit diagnostic X-Phantomwall-* response headers. Defaults to false for OpSec. */
  debugHeaders?: boolean;
  /** Shadow / dry-run mode: evaluates and emits shadow_decision events without blocking or mutating HTML. */
  dryRun?: boolean;
  /** Default failure policy when detection times out, errors, or circuit breaker is open. Defaults to 'open'. */
  failPolicy?: FailPolicy;
  /** Optional per-route fail-open / fail-closed policy overrides. */
  routeFailPolicies?: RouteFailPolicyRule[];
  /** Optional OpenTelemetry instrumentation hook. */
  otel?: OtelHook;
  /** Optional RFC 9421 Web Bot Auth gateway for authorized AI agents. */
  agentAuth?: { registry: AgentKeyRegistry; maxClockSkewSec?: number };
}

export class PhantomwallMiddleware {
  readonly phantomwall: Phantomwall;
  readonly fragments: FragmentDeliveryManager;
  readonly sessionStore: SessionStore<unknown>;
  readonly logger: StructuredLogger;
  readonly metrics: MetricsRegistry;
  readonly events: PhantomwallEventBus;
  readonly circuitBreaker: CircuitBreaker;
  private readonly nonceStore = new ChallengeNonceStore();
  private readonly limiter: SlidingWindowLimiter;
  private readonly clientScriptUrl: string;
  private readonly routeModes?: RouteModeRule[];
  private readonly routeSeverities?: RouteSeverityRule[];
  private readonly adminToken?: string;
  private readonly poisonedContentHashes = new Set<string>();
  private readonly varyNesting: boolean;
  private readonly shapeshiftDevMode: boolean;
  private readonly enableMetricsEndpoint: boolean;
  private readonly detectionTimeoutMs: number;
  private readonly poiSecret: string;
  private readonly poiDifficulty: number;
  private readonly trustTlsHeaders: boolean;
  private readonly debugHeaders: boolean;
  private readonly dryRun: boolean;
  private readonly failPolicy: FailPolicy;
  private readonly routeFailPolicies?: RouteFailPolicyRule[];
  private readonly otel?: OtelHook;
  private readonly agentAuth?: { registry: AgentKeyRegistry; maxClockSkewSec?: number };
  private readonly agentLimiters = new Map<string, SlidingWindowLimiter>();
  private readonly startedAt = Date.now();
  private readonly onSearchBotVerified?: (event: SearchBotBypassEvent) => void;
  private readonly onShapeshiftSourceMap?: (sessionId: string, sourceMap: ShapeshiftSourceMap) => void;
  private watermarkMod: WatermarkConstructor | null = null;
  private poisonMod: PoisonConstructor | null = null;

  constructor(options: PhantomwallMiddlewareOptions = {}) {
    validateMiddlewareConfig({
      detectionTimeoutMs: options.detectionTimeoutMs,
      rateLimitMax: options.rateLimitMax,
      rateLimitWindowMs: options.rateLimitWindowMs,
      thresholds: options.config?.thresholds,
    });

    this.poiSecret = options.poiSecret ?? randomBytes(32).toString('hex');
    this.poiDifficulty = options.poiDifficulty ?? 3;
    this.trustTlsHeaders = options.trustTlsHeaders ?? false;
    this.debugHeaders = options.debugHeaders ?? false;
    this.dryRun = options.dryRun ?? false;
    this.failPolicy = options.failPolicy ?? 'open';
    this.routeFailPolicies = options.routeFailPolicies;
    this.otel = options.otel;
    this.agentAuth = options.agentAuth;

    this.phantomwall = new Phantomwall(options.config);
    this.fragments = new FragmentDeliveryManager({
      requireProofsAfter: options.fragmentRequireProofsAfter ?? 1,
      proofDifficulty: options.fragmentProofDifficulty ?? 3,
      minShardIntervalMs: options.fragmentMinIntervalMs ?? 0,
    });
    this.events = new PhantomwallEventBus();
    this.metrics = new MetricsRegistry();
    this.logger = new StructuredLogger({
      level: options.config?.logging?.level ?? 'info',
      format: options.logFormat ?? 'json',
    });
    this.sessionStore =
      options.sessionStore ??
      new InMemorySessionStore({
        onExpire: (key) => this.events.emit('session_expired', { sessionId: key }),
      });
    this.circuitBreaker = new CircuitBreaker({
      ...options.circuitBreaker,
      onOpen: (errorRate) => {
        this.metrics.setCircuitBreakerOpen(true);
        this.logger.warn('Circuit breaker opened — bypassing detection', { meta: { errorRate } });
        this.events.emit('circuit_open', { errorRate });
        options.circuitBreaker?.onOpen?.(errorRate);
      },
      onClose: () => {
        this.metrics.setCircuitBreakerOpen(false);
        this.logger.info('Circuit breaker closed — detection resumed');
        this.events.emit('circuit_close', {});
        options.circuitBreaker?.onClose?.();
      },
    });
    this.limiter = new SlidingWindowLimiter(
      options.rateLimitMax ?? 120,
      options.rateLimitWindowMs ?? 60_000,
    );
    this.clientScriptUrl = options.clientScriptUrl ?? CLIENT_SCRIPT_PATH;
    this.routeModes = options.routeModes;
    this.routeSeverities = options.routeSeverities;
    this.adminToken = options.adminToken;
    this.varyNesting = options.varyNesting ?? false;
    this.shapeshiftDevMode = options.shapeshiftDevMode ?? process.env.NODE_ENV === 'development';
    this.enableMetricsEndpoint = options.enableMetricsEndpoint ?? false;
    this.detectionTimeoutMs = options.detectionTimeoutMs ?? 10;
    this.onSearchBotVerified = options.onSearchBotVerified;
    this.onShapeshiftSourceMap = options.onShapeshiftSourceMap;
  }

  on(event: PhantomwallEventName, listener: PhantomwallEventListener): () => void {
    return this.events.on(event, listener);
  }

  private async getWatermark(): Promise<WatermarkConstructor> {
    if (!this.watermarkMod) {
      const modName = '@phantomwall/watermark';
      this.watermarkMod = await (import(/* @vite-ignore */ modName) as Promise<WatermarkConstructor>);
    }
    return this.watermarkMod;
  }

  private async getPoison(): Promise<PoisonConstructor> {
    if (!this.poisonMod) {
      const modName = '@phantomwall/poison';
      this.poisonMod = await (import(/* @vite-ignore */ modName) as Promise<PoisonConstructor>);
    }
    return this.poisonMod;
  }

  private deriveFeatureKey(sessionId: string, domain: 'fragments' | 'shapeshift' | 'watermark'): string {
    return Buffer.from(
      hkdfSync('sha256', Buffer.from(this.poiSecret, 'utf8'), Buffer.from(sessionId, 'utf8'), Buffer.from(domain, 'utf8'), 32),
    ).toString('hex');
  }

  private setDebugHeader(res: NormalizedResponse, name: string, value: string): void {
    if (this.debugHeaders) {
      res.setHeader(name, value);
    }
  }

  private isHttps(req: NormalizedRequest): boolean {
    if (req.socket?.encrypted === true) return true;
    const proto = req.headers['x-forwarded-proto'];
    if (typeof proto === 'string') {
      return proto.split(',')[0]!.trim().toLowerCase() === 'https';
    }
    return false;
  }

  private appendCookie(res: NormalizedResponse, cookieValue: string): void {
    const existing = res.getHeader('set-cookie');
    if (existing) {
      res.setHeader('Set-Cookie', `${existing}, ${cookieValue}`);
    } else {
      res.setHeader('Set-Cookie', cookieValue);
    }
  }

  private formatSessionCookie(sessionId: string, secure: boolean): string {
    const secureFlag = secure ? '; Secure' : '';
    return `${PHANTOMWALL_COOKIE}=${sessionId}; Path=/; HttpOnly${secureFlag}; SameSite=Strict; Max-Age=1800`;
  }

  private isAgentRouteAllowed(url: string, allowRoutes?: string[]): boolean {
    if (!allowRoutes || allowRoutes.length === 0) return true;
    const pathname = url.split('?')[0] ?? url;
    for (const pattern of allowRoutes) {
      if (pattern === '*') return true;
      if (pattern.endsWith('/*')) {
        const prefix = pattern.slice(0, -1);
        if (pathname === pattern.slice(0, -2) || pathname.startsWith(prefix)) return true;
      } else if (pattern.endsWith('*')) {
        if (pathname.startsWith(pattern.slice(0, -1))) return true;
      } else if (pathname === pattern) {
        return true;
      }
    }
    return false;
  }

  private resolveFailPolicy(url: string): FailPolicy {
    if (!this.routeFailPolicies || this.routeFailPolicies.length === 0) return this.failPolicy;
    const pathname = url.split('?')[0] ?? url;
    for (const rule of this.routeFailPolicies) {
      if (rule.match === '*') return rule.policy;
      if (rule.match.endsWith('/*')) {
        const prefix = rule.match.slice(0, -1);
        if (pathname === rule.match.slice(0, -2) || pathname.startsWith(prefix)) {
          return rule.policy;
        }
      } else if (rule.match.endsWith('*')) {
        if (pathname.startsWith(rule.match.slice(0, -1))) return rule.policy;
      } else if (pathname === rule.match) {
        return rule.policy;
      }
    }
    return this.failPolicy;
  }

  private async runStage<T>(
    stage: 'detection' | 'scoring' | 'transformation' | 'seo_verify' | 'poi_verify' | 'fragment_deliver',
    attributes: Record<string, string | number | boolean>,
    fn: () => Promise<T> | T,
  ): Promise<T> {
    if (this.otel?.traceStage) {
      return this.otel.traceStage(stage, attributes, fn);
    }
    return await fn();
  }

  private async hydrateSessionFromStore(sessionId: string | null): Promise<void> {
    if (!sessionId || this.phantomwall.getSession(sessionId)) return;
    try {
      const stored = await this.sessionStore.get(sessionId);
      if (stored && typeof stored === 'object' && 'id' in stored && 'ip' in stored && 'userAgent' in stored) {
        this.phantomwall.importSession(stored as PhantomwallSession);
      }
    } catch {
      // Non-fatal: continue with fresh in-memory session
    }
  }

  async handle(
    req: NormalizedRequest,
    res: NormalizedResponse,
  ): Promise<PhantomwallMiddlewareResult | null> {
    if (req.url === INIT_ENDPOINT && req.method === 'POST') {
      await this.handleInitRequest(req, res);
      return null;
    }

    if (req.url === POI_VERIFY_ENDPOINT && req.method === 'POST') {
      await this.runStage('poi_verify', { 'http.url': req.url }, () => this.handlePoiVerify(req, res));
      return null;
    }

    if ((req.url === PROOF_ENDPOINT || req.url === TELEMETRY_ENDPOINT) && req.method === 'POST') {
      await this.handleProofSubmission(req, res);
      return null;
    }

    if (req.url.startsWith(SHARD_ENDPOINT)) {
      await this.runStage('fragment_deliver', { 'http.method': req.method }, () => this.handleShardRequest(req, res));
      return null;
    }

    if (req.url === VERIFY_ENDPOINT && req.method === 'POST') {
      this.handleVerifyRequest(req, res);
      return null;
    }

    if (req.url === HEALTH_ENDPOINT && req.method === 'GET') {
      const open = this.circuitBreaker.isOpen();
      const stats = this.phantomwall.getStats();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: open ? 'degraded' : 'ok',
          uptime: Math.floor((Date.now() - this.startedAt) / 1000),
          activeSessions: stats.activeSessions,
          circuitBreakerOpen: open,
          version: SDK_VERSION,
        }),
      );
      return null;
    }

    if (req.url === METRICS_ENDPOINT && req.method === 'GET' && this.enableMetricsEndpoint) {
      const stats = this.phantomwall.getStats();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      res.end(this.metrics.toPrometheusText(stats.activeSessions));
      return null;
    }

    // Enforce rate limiting BEFORE any WebSocket/multipart protocol skip checks
    if (!this.limiter.allow(req.ip)) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '60');
      res.end('Too Many Requests');
      return null;
    }

    // Skip only genuine WebSocket upgrades and multipart upload mutations
    const methodUpper = req.method.toUpperCase();
    const upgradeHeader = req.headers['upgrade'];
    const connectionHeader = req.headers['connection'];
    const wsKeyHeader = req.headers['sec-websocket-key'];
    const isGenuineWebSocket =
      methodUpper === 'GET' &&
      typeof upgradeHeader === 'string' &&
      upgradeHeader.toLowerCase() === 'websocket' &&
      typeof connectionHeader === 'string' &&
      connectionHeader.toLowerCase().includes('upgrade') &&
      typeof wsKeyHeader === 'string' &&
      wsKeyHeader.trim().length > 0;
    if (isGenuineWebSocket) {
      return null;
    }

    const contentTypeHeader = req.headers['content-type'];
    const isGenuineMultipart =
      (methodUpper === 'POST' || methodUpper === 'PUT' || methodUpper === 'PATCH') &&
      typeof contentTypeHeader === 'string' &&
      contentTypeHeader.toLowerCase().startsWith('multipart/form-data') &&
      contentTypeHeader.toLowerCase().includes('boundary=');
    if (isGenuineMultipart) {
      return null;
    }

    const effectiveFailPolicy = this.resolveFailPolicy(req.url);

    // Circuit breaker handling: fail open by default, or 503 if route requires fail-closed
    if (this.circuitBreaker.isOpen()) {
      this.setDebugHeader(res, 'X-Phantomwall-Bypass', 'circuit_breaker');
      if (effectiveFailPolicy === 'closed' && !this.dryRun) {
        res.statusCode = 503;
        res.end('Service Unavailable');
      }
      return null;
    }

    // Hydrate cross-instance session from SessionStore if not in local cache
    await this.hydrateSessionFromStore(this.extractSessionId(req));

    const config = this.phantomwall.getConfig();
    const effectiveMode = matchRouteMode(req.url, this.routeModes, config.mode);

    // Dual-track AI Agent Gateway (RFC 9421 Web Bot Auth)
    if (this.agentAuth && req.headers['signature'] && req.headers['signature-input']) {
      const auth = verifyWebBotAuth(req, this.agentAuth.registry, {
        nonceStore: this.nonceStore,
        maxClockSkewSec: this.agentAuth.maxClockSkewSec,
      });
      if (auth.verified && auth.agent && this.isAgentRouteAllowed(req.url, auth.agent.allowRoutes)) {
        let agentLimiter = this.agentLimiters.get(auth.agent.keyId);
        if (!agentLimiter) {
          agentLimiter = new SlidingWindowLimiter(auth.agent.maxRequestsPerMinute, 60_000, 6, 100);
          this.agentLimiters.set(auth.agent.keyId, agentLimiter);
        }
        if (!agentLimiter.allow(auth.agent.keyId)) {
          res.statusCode = 429;
          res.setHeader('Retry-After', '60');
          res.end('Agent Rate Limit Exceeded');
          return null;
        }

        const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
        const session = this.phantomwall.getOrCreateSession(req.ip, ua);
        const assessment = {
          sessionId: session.id,
          score: 0,
          level: 'none' as const,
          category: 'search_engine' as const,
          signals: [],
          decision: {
            action: 'allow' as const,
            reason: `Authorized AI agent: ${auth.agent.agentName}`,
            confidence: 1,
            appliedRules: ['web_bot_auth:rfc9421'],
          },
          assessedAt: Date.now(),
        };
        this.events.emit('agent_authorized', {
          agentName: auth.agent.agentName,
          keyId: auth.agent.keyId,
          url: req.url,
          scopes: auth.agent.scopes,
        });
        this.setDebugHeader(res, 'X-Phantomwall-Agent', auth.agent.agentName);
        return {
          assessment,
          session,
          headers: {
            'x-phantomwall-session': session.id,
            'x-phantomwall-action': 'allow',
          },
        };
      }
    }

    // Hybrid SEO verification MUST run BEFORE phantomwall.evaluate()
    let verifiedSearchBot = false;
    let claimedBot: string | null = null;
    let verifiedMethod: 'dns' | 'asn' | null = null;
    if (effectiveMode === 'hybrid' && config.seo.allowVerifiedSearchBots) {
      const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      claimedBot = detectSearchBotClaim(ua);
      if (claimedBot) {
        const verification = await this.runStage('seo_verify', { 'phantomwall.claimed_bot': claimedBot }, () =>
          verifySearchBotIdentity(req.ip, claimedBot!, {
            verifyViaDNS: config.seo.verifyViaDNS,
            verifyViaASN: config.seo.verifyViaASN,
          }),
        );
        verifiedSearchBot = verification.verified;
        verifiedMethod = verification.method;
      }
    }

    const tlsFingerprint = extractJA4Fingerprint(req.socket);

    const phantomwallReq: PhantomwallRequest = {
      ip: req.ip,
      method: req.method,
      url: req.url,
      headers: req.headers,
      tlsFingerprint: tlsFingerprint ?? undefined,
      verifiedSearchBot,
      trustTlsHeaders: this.trustTlsHeaders,
    };

    const startMs = Date.now();
    let result: PhantomwallMiddlewareResult;
    try {
      const outcome = await this.runStage('detection', { 'http.method': req.method, 'http.url': req.url }, () =>
        withTimeout(this.phantomwall.evaluate(phantomwallReq), this.detectionTimeoutMs),
      );
      if (outcome.timedOut) {
        this.metrics.recordError();
        this.circuitBreaker.recordFailure();
        this.logger.warn(
          effectiveFailPolicy === 'closed'
            ? 'Detection pipeline timed out — failing closed'
            : 'Detection pipeline timed out — failing open',
          {
            latencyMs: Date.now() - startMs,
            action: effectiveFailPolicy === 'closed' ? 'error_503' : 'allow',
          },
        );
        this.setDebugHeader(res, 'X-Phantomwall-Bypass', 'detection_timeout');
        if (effectiveFailPolicy === 'closed' && !this.dryRun) {
          res.statusCode = 503;
          res.end('Service Unavailable');
        }
        return null;
      }
      result = outcome.value;
      this.circuitBreaker.recordSuccess();
    } catch (err) {
      this.metrics.recordError();
      this.circuitBreaker.recordFailure();
      this.logger.error(
        effectiveFailPolicy === 'closed'
          ? 'Detection pipeline error — failing closed'
          : 'Detection pipeline error — failing open',
        {
          meta: { error: err instanceof Error ? err.message : String(err) },
        },
      );
      this.setDebugHeader(res, 'X-Phantomwall-Bypass', 'detection_error');
      if (effectiveFailPolicy === 'closed' && !this.dryRun) {
        res.statusCode = 503;
        res.end('Service Unavailable');
      }
      return null;
    }

    // Persist session to unified SessionStore for horizontal scaling
    try {
      await this.sessionStore.set(result.session.id, result.session, undefined, req.ip);
    } catch {
      // Non-fatal: keep request serving
    }

    const latencyMs = Date.now() - startMs;
    const action = result.assessment.decision.action;
    this.metrics.recordRequest(action, result.assessment.score, latencyMs);
    this.otel?.recordMetrics?.(action, result.assessment.score, latencyMs);

    if (result.assessment.score > 0) {
      this.events.emit('threat', {
        sessionId: result.session.id,
        score: result.assessment.score,
        action,
      });
    }
    if (this.dryRun) {
      this.events.emit('shadow_decision', {
        sessionId: result.session.id,
        wouldAction: action,
        score: result.assessment.score,
        url: req.url,
      });
      this.setDebugHeader(res, 'X-Phantomwall-Shadow', action);
    } else if (action === 'block' || action === 'poison' || action === 'challenge') {
      this.events.emit(action, {
        sessionId: result.session.id,
        score: result.assessment.score,
        url: req.url,
      });
    }

    this.logger.debug('Request evaluated', {
      sessionId: result.session.id,
      action,
      score: result.assessment.score,
      latencyMs,
      signals: result.assessment.signals.map(s => s.source),
    });

    if (this.debugHeaders) {
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
    }

    this.appendCookie(res, this.formatSessionCookie(result.session.id, this.isHttps(req)));

    if (claimedBot) {
      if (verifiedSearchBot && verifiedMethod) {
        this.setDebugHeader(res, 'X-Phantomwall-SEO', `verified:${claimedBot}:${verifiedMethod}`);
        this.onSearchBotVerified?.({
          timestamp: Date.now(),
          bot: claimedBot,
          ip: req.ip,
          url: req.url,
          method: verifiedMethod,
        });
        return result;
      }
      this.setDebugHeader(res, 'X-Phantomwall-SEO', 'unverified');
    }

    if (result.assessment.decision.action === 'block' && !this.dryRun) {
      res.statusCode = 403;
      res.end('Forbidden');
      return null;
    }

    return result;
  }

  async transformHtml(
    html: string,
    result: PhantomwallMiddlewareResult,
    requestUrl = '/',
    options?: { verifiedSearchBot?: boolean },
  ): Promise<string> {
    if (this.dryRun) {
      return html;
    }
    return this.runStage(
      'transformation',
      { 'http.url': requestUrl, 'phantomwall.action': result.assessment.decision.action },
      async () => {
        const config = this.phantomwall.getConfig();
        const effectiveMode: ContentMode = matchRouteMode(requestUrl, this.routeModes, config.mode);

        // Verified search bots in hybrid mode always receive clean, unmodified semantic HTML
        if (effectiveMode === 'hybrid' && options?.verifiedSearchBot) {
          return html;
        }

        const { action } = result.assessment.decision;

        // 1. Adversarial poisoning (for high-confidence detected bots)
        if (action === 'poison' && config.protection.poisoning) {
          try {
            const mod = await this.getPoison();
            const intensity = this.resolvePoisonSeverity(requestUrl);
            const engine = new mod.PoisonEngine({ seed: result.session.watermarkSeed, intensity });
            html = engine.poisonHTML(html, result.session.watermarkSeed);
            this.recordPoisonedHashInternal(createHash('sha256').update(html).digest('hex'));
          } catch {
            // poison failure is non-fatal — fall through
          }
        }

    // 2. Fragmented mode: adaptive AES-256-GCM sharding with HKDF-separated server key
    if (
      effectiveMode === 'fragmented' ||
      (config.protection.contentFragments && (action === 'degrade' || action === 'poison'))
    ) {
      const fragmentKey = this.deriveFeatureKey(result.session.id, 'fragments');
      const meta = this.fragments.prepare(result.session.id, fragmentKey, html);
      return buildFragmentShellHtml(meta, this.clientScriptUrl);
    }

    // 3. Canvas mode: render container with WCAG/print semantic fallback
    if (effectiveMode === 'canvas' || (effectiveMode === 'hybrid' && action === 'degrade')) {
      const scriptTag = `<script src="${this.clientScriptUrl}" data-session="${result.session.id}" defer></script>`;
      const printStyle =
        '<style>@media print{.pw-canvas-hide{display:none!important}.pw-print-fallback{display:block!important}}</style>';
      let out = html.includes('</head>')
        ? html.replace('</head>', `${printStyle}${scriptTag}</head>`)
        : `${printStyle}${scriptTag}${html}`;
      out = out.replace(
        /<body([^>]*)>/i,
        `<body$1 data-phantomwall-mode="canvas" data-phantomwall-seed="${result.session.shapeshiftSeed}">`,
      );
      return out;
    }

    // 4. DOM shapeshifting (deterministic per session seed)
    if (config.protection.domShapeshifting) {
      const shifted = shapeshiftHtml(html, {
        seed: result.session.shapeshiftSeed,
        varyNesting: this.varyNesting,
        devMode: this.shapeshiftDevMode,
      });
      html = shifted.html;
      if (shifted.sourceMap && this.onShapeshiftSourceMap) {
        this.onShapeshiftSourceMap(result.session.id, shifted.sourceMap);
      }
    }

    // 5. Content DNA watermarking (non-fatal if package not installed)
    if (config.protection.watermarking && (action === 'allow' || action === 'monitor')) {
      try {
        const mod = await this.getWatermark();
        const engine = new mod.WatermarkEngine();
        html = engine.encode(html, result.session.watermarkSeed);
      } catch {
        // watermark failure is non-fatal
      }
    }

    // 6. Inject client script & mode metadata
    const scriptTag = `<script src="${this.clientScriptUrl}" data-session="${result.session.id}" defer></script>`;
    html = html.includes('</head>') ? html.replace('</head>', `${scriptTag}</head>`) : `${scriptTag}${html}`;

    if (action === 'degrade' || action === 'challenge' || action === 'poison') {
      html = html.replace(
        /<body([^>]*)>/i,
        `<body$1 data-phantomwall-mode="${action}" data-phantomwall-seed="${result.session.shapeshiftSeed}">`,
      );
    }

    return html;
      },
    );
  }

  private handleShardRequest(req: NormalizedRequest, res: NormalizedResponse): void {
    const sessionId = this.extractSessionId(req);
    if (!sessionId) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end('{"error":"missing_session"}');
      return;
    }

    if (req.method === 'GET') {
      const meta = this.fragments.getMetadata(sessionId);
      if (!meta) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end('{"error":"fragment_session_not_found"}');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(meta));
      return;
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? tryParseJSON(req.body) : req.body;
      if (!body || typeof body.shardIndex !== 'number') {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end('{"error":"invalid_shard_request"}');
        return;
      }

      const proof = typeof body.interactionProof === 'string' ? body.interactionProof : undefined;
      const delivered = this.fragments.deliver(sessionId, body.shardIndex, proof);
      res.statusCode = delivered.shard ? 200 : 403;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(delivered));
      return;
    }

    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end('{"error":"method_not_allowed"}');
  }

  private resolvePoisonSeverity(url: string): 'light' | 'medium' | 'heavy' {
    if (!this.routeSeverities || this.routeSeverities.length === 0) return 'medium';
    const pathname = url.split('?')[0] ?? url;
    for (const rule of this.routeSeverities) {
      if (rule.match === '*') return rule.intensity;
      if (rule.match.endsWith('/*')) {
        const prefix = rule.match.slice(0, -1);
        if (pathname === rule.match.slice(0, -2) || pathname.startsWith(prefix)) {
          return rule.intensity;
        }
      } else if (rule.match.endsWith('*')) {
        if (pathname.startsWith(rule.match.slice(0, -1))) return rule.intensity;
      } else if (pathname === rule.match) {
        return rule.intensity;
      }
    }
    return 'medium';
  }

  private handleVerifyRequest(req: NormalizedRequest, res: NormalizedResponse): void {
    res.setHeader('Content-Type', 'application/json');

    if (!this.adminToken) {
      res.statusCode = 403;
      res.end('{"error":"verify_endpoint_disabled"}');
      return;
    }

    const auth = typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : '';
    const presented = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const expectedBuf = Buffer.from(this.adminToken);
    const presentedBuf = Buffer.from(presented);
    const authorized =
      expectedBuf.length === presentedBuf.length &&
      expectedBuf.length > 0 &&
      timingSafeEqual(expectedBuf, presentedBuf);

    if (!authorized) {
      res.statusCode = 401;
      res.end('{"error":"unauthorized"}');
      return;
    }

    const body = typeof req.body === 'string' ? tryParseJSON(req.body) : req.body;
    if (!body) {
      res.statusCode = 400;
      res.end('{"error":"invalid_body"}');
      return;
    }

    const hash =
      typeof body.contentHash === 'string'
        ? body.contentHash
        : typeof body.content === 'string'
          ? createHash('sha256').update(body.content).digest('hex')
          : null;

    if (!hash) {
      res.statusCode = 400;
      res.end('{"error":"missing_content_or_hash"}');
      return;
    }

    res.statusCode = 200;
    res.end(JSON.stringify({ hash, poisoned: this.poisonedContentHashes.has(hash) }));
  }

  private recordPoisonedHashInternal(hash: string): void {
    if (this.poisonedContentHashes.has(hash)) return;
    if (this.poisonedContentHashes.size >= MAX_POISONED_HASHES) {
      const oldest = this.poisonedContentHashes.values().next().value;
      if (oldest !== undefined) this.poisonedContentHashes.delete(oldest);
    }
    this.poisonedContentHashes.add(hash);
  }

  recordPoisonedHash(hash: string): void {
    this.recordPoisonedHashInternal(hash);
  }

  private async handleInitRequest(req: NormalizedRequest, res: NormalizedResponse): Promise<void> {
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    const existingId = this.extractSessionId(req);
    await this.hydrateSessionFromStore(existingId);
    const session =
      (existingId ? this.phantomwall.getSession(existingId) : undefined) ??
      this.phantomwall.getOrCreateSession(req.ip, ua);

    try {
      await this.sessionStore.set(session.id, session, undefined, req.ip);
    } catch {
      // Non-fatal
    }

    const challenge = createSignedChallenge(this.poiSecret, session.id, {
      difficulty: this.poiDifficulty,
      level: 'passive',
    });

    this.appendCookie(res, this.formatSessionCookie(session.id, this.isHttps(req)));
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ sessionId: session.id, challenge }));
  }

  private handlePoiVerify(req: NormalizedRequest, res: NormalizedResponse): void {
    res.setHeader('Content-Type', 'application/json');
    const sessionId = this.extractSessionId(req);
    if (!sessionId) {
      res.statusCode = 400;
      res.end('{"error":"missing_session"}');
      return;
    }

    const body = typeof req.body === 'string' ? tryParseJSON(req.body) : req.body;
    if (!body || typeof body !== 'object') {
      res.statusCode = 400;
      res.end('{"error":"invalid_body"}');
      return;
    }

    const challenge = body.challenge as SignedPoiChallenge | undefined;
    if (!challenge || typeof challenge !== 'object' || typeof challenge.signature !== 'string') {
      res.statusCode = 400;
      res.end('{"error":"missing_signed_challenge"}');
      return;
    }

    const check = verifyAndConsumeChallenge(this.poiSecret, challenge, sessionId, this.nonceStore);
    if (!check.valid) {
      res.statusCode = 403;
      res.end(JSON.stringify({ ok: false, error: check.reason }));
      return;
    }

    const hasCounter = typeof body.counter === 'number';
    const hasDigest = typeof body.proofDigest === 'string' && /^[a-f0-9]{64}$/i.test(body.proofDigest);
    if (hasCounter) {
      if (!verifyPoW(challenge.nonce, body.counter as number, challenge.difficulty)) {
        res.statusCode = 403;
        res.end('{"ok":false,"error":"invalid_pow"}');
        return;
      }
    } else if (!hasDigest) {
      res.statusCode = 400;
      res.end('{"ok":false,"error":"missing_proof_digest_or_counter"}');
      return;
    }

    const poiToken = issueProofToken(this.poiSecret, sessionId, 900);
    this.appendCookie(res, formatProofCookie(poiToken, 900, this.isHttps(req)));
    res.statusCode = 200;
    res.end('{"ok":true}');
  }

  private async handleProofSubmission(req: NormalizedRequest, res: NormalizedResponse): Promise<void> {
    const sessionId = this.extractSessionId(req);
    if (!sessionId) {
      res.statusCode = 400;
      res.end('{"error":"missing_session"}');
      return;
    }

    await this.hydrateSessionFromStore(sessionId);

    const body = typeof req.body === 'string' ? tryParseJSON(req.body) : req.body;
    if (!body || typeof body !== 'object') {
      res.statusCode = 400;
      res.end('{"error":"invalid_body"}');
      return;
    }

    // If PoI token cookie is present, verify it binds to this session
    const poiCookie = this.extractCookie(req, PROOF_TOKEN_COOKIE);
    if (poiCookie && !verifyProofToken(this.poiSecret, poiCookie, sessionId)) {
      res.statusCode = 403;
      res.end('{"error":"invalid_poi_token"}');
      return;
    }

    const rawProofs: unknown[] = Array.isArray(body.proofs) ? body.proofs : [body];
    if (rawProofs.length === 0 || rawProofs.length > MAX_PROOFS_PER_BATCH) {
      res.statusCode = 400;
      res.end('{"error":"invalid_proof_batch_size"}');
      return;
    }

    const accepted: InteractionProof[] = [];
    for (const item of rawProofs) {
      if (!item || typeof item !== 'object') {
        res.statusCode = 400;
        res.end('{"error":"invalid_proof_format"}');
        return;
      }
      const p = item as Record<string, unknown>;
      if (
        typeof p.type !== 'string' ||
        !ALLOWED_PROOF_TYPES.has(p.type) ||
        typeof p.hash !== 'string' ||
        p.hash.length === 0
      ) {
        res.statusCode = 400;
        res.end('{"error":"invalid_proof_format"}');
        return;
      }
      accepted.push({
        type: p.type as InteractionProof['type'],
        timestamp: Date.now(),
        data: p.data,
        hash: p.hash,
      });
    }

    for (const proof of accepted) {
      this.phantomwall.receiveProof(sessionId, proof);
    }

    const updated = this.phantomwall.getSession(sessionId);
    if (updated) {
      try {
        await this.sessionStore.set(updated.id, updated, undefined, updated.ip);
      } catch {
        // Non-fatal
      }
    }

    res.statusCode = 204;
    res.end();
  }

  private extractCookie(req: NormalizedRequest, name: string): string | null {
    const cookie = req.headers['cookie'];
    if (typeof cookie !== 'string') return null;
    const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match?.[1] ?? null;
  }

  private extractSessionId(req: NormalizedRequest): string | null {
    const val = this.extractCookie(req, PHANTOMWALL_COOKIE);
    return val && /^[a-f0-9]+$/.test(val) ? val : null;
  }
}

function tryParseJSON(str: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(str);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function createPhantomwallMiddleware(options?: PhantomwallMiddlewareOptions): PhantomwallMiddleware {
  return new PhantomwallMiddleware(options);
}

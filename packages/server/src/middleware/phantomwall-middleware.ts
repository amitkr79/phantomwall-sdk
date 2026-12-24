import { createHash, timingSafeEqual } from 'crypto';
import {
  Phantomwall,
  type PhantomwallConfig,
  type PhantomwallRequest,
  type PhantomwallMiddlewareResult,
  type InteractionProof,
  type ContentMode,
} from '@phantomwall/core';
import { extractJA4Fingerprint } from '../fingerprint/ja4';
import { SlidingWindowLimiter } from '../ratelimit/sliding-window';
import { shapeshiftHtml, type ShapeshiftSourceMap } from '../transform/shapeshifter';
import { FragmentDeliveryManager, buildFragmentShellHtml } from '../transform/fragments';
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
const PROOF_ENDPOINT = '/__phantomwall/proof';
const SHARD_ENDPOINT = '/__phantomwall/shard';
const VERIFY_ENDPOINT = '/__phantomwall/verify';
const HEALTH_ENDPOINT = '/__phantomwall/health';
const METRICS_ENDPOINT = '/__phantomwall/metrics';
const SDK_VERSION = '0.1.0';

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
}

export class PhantomwallMiddleware {
  readonly phantomwall: Phantomwall;
  readonly fragments: FragmentDeliveryManager;
  readonly sessionStore: SessionStore<unknown>;
  readonly logger: StructuredLogger;
  readonly metrics: MetricsRegistry;
  readonly events: PhantomwallEventBus;
  readonly circuitBreaker: CircuitBreaker;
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

    this.phantomwall = new Phantomwall(options.config);
    this.fragments = new FragmentDeliveryManager({
      requireProofsAfter: options.fragmentRequireProofsAfter ?? 1,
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

  async handle(
    req: NormalizedRequest,
    res: NormalizedResponse,
  ): Promise<PhantomwallMiddlewareResult | null> {
    if (req.url === PROOF_ENDPOINT && req.method === 'POST') {
      this.handleProofSubmission(req, res);
      return null;
    }

    if (req.url.startsWith(SHARD_ENDPOINT)) {
      this.handleShardRequest(req, res);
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

    // Skip WebSocket upgrades and multipart file uploads
    const upgradeHeader = req.headers['upgrade'];
    if (typeof upgradeHeader === 'string' && upgradeHeader.toLowerCase() === 'websocket') {
      return null;
    }
    const contentTypeHeader = req.headers['content-type'];
    if (typeof contentTypeHeader === 'string' && contentTypeHeader.toLowerCase().includes('multipart/form-data')) {
      return null;
    }

    if (!this.limiter.allow(req.ip)) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '60');
      res.end('Too Many Requests');
      return null;
    }

    // Circuit breaker fail-open: never block legitimate traffic on SDK errors
    if (this.circuitBreaker.isOpen()) {
      res.setHeader('X-Phantomwall-Bypass', 'circuit_breaker');
      return null;
    }

    const tlsFingerprint = extractJA4Fingerprint(req.socket);

    const phantomwallReq: PhantomwallRequest = {
      ip: req.ip,
      method: req.method,
      url: req.url,
      headers: req.headers,
      tlsFingerprint: tlsFingerprint ?? undefined,
    };

    const startMs = Date.now();
    let result: PhantomwallMiddlewareResult;
    try {
      const outcome = await withTimeout(this.phantomwall.evaluate(phantomwallReq), this.detectionTimeoutMs);
      if (outcome.timedOut) {
        this.metrics.recordError();
        this.circuitBreaker.recordFailure();
        this.logger.warn('Detection pipeline timed out — failing open', {
          latencyMs: Date.now() - startMs,
          action: 'allow',
        });
        res.setHeader('X-Phantomwall-Bypass', 'detection_timeout');
        return null;
      }
      result = outcome.value;
      this.circuitBreaker.recordSuccess();
    } catch (err) {
      this.metrics.recordError();
      this.circuitBreaker.recordFailure();
      this.logger.error('Detection pipeline error — failing open', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      });
      res.setHeader('X-Phantomwall-Bypass', 'detection_error');
      return null;
    }

    const latencyMs = Date.now() - startMs;
    const action = result.assessment.decision.action;
    this.metrics.recordRequest(action, result.assessment.score, latencyMs);

    if (result.assessment.score > 0) {
      this.events.emit('threat', {
        sessionId: result.session.id,
        score: result.assessment.score,
        action,
      });
    }
    if (action === 'block' || action === 'poison' || action === 'challenge') {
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

    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }

    res.setHeader(
      'Set-Cookie',
      `${PHANTOMWALL_COOKIE}=${result.session.id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800`,
    );

    const config = this.phantomwall.getConfig();
    const effectiveMode = matchRouteMode(req.url, this.routeModes, config.mode);

    // Hybrid SEO verification: verified search engines receive clean HTML
    if (effectiveMode === 'hybrid' && config.seo.allowVerifiedSearchBots) {
      const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const claimedBot = detectSearchBotClaim(ua);
      if (claimedBot) {
        const verification = await verifySearchBotIdentity(req.ip, claimedBot, {
          verifyViaDNS: config.seo.verifyViaDNS,
          verifyViaASN: config.seo.verifyViaASN,
        });
        if (verification.verified && verification.method) {
          res.setHeader('X-Phantomwall-SEO', `verified:${claimedBot}:${verification.method}`);
          this.onSearchBotVerified?.({
            timestamp: Date.now(),
            bot: claimedBot,
            ip: req.ip,
            url: req.url,
            method: verification.method,
          });
          return result;
        }
        res.setHeader('X-Phantomwall-SEO', 'unverified');
      }
    }

    if (result.assessment.decision.action === 'block') {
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
        this.poisonedContentHashes.add(createHash('sha256').update(html).digest('hex'));
      } catch {
        // poison failure is non-fatal — fall through
      }
    }

    // 2. Fragmented mode: adaptive AES-256-GCM sharding with proof chain
    if (
      effectiveMode === 'fragmented' ||
      (config.protection.contentFragments && (action === 'degrade' || action === 'poison'))
    ) {
      const meta = this.fragments.prepare(result.session.id, result.session.shapeshiftSeed, html);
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

  recordPoisonedHash(hash: string): void {
    this.poisonedContentHashes.add(hash);
  }

  private handleProofSubmission(req: NormalizedRequest, res: NormalizedResponse): void {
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

    const proofBody = body as Record<string, unknown>;
    const proofType = proofBody.type;
    const proofData = proofBody.data;
    const proofHash = proofBody.hash;

    if (
      typeof proofType !== 'string' ||
      !['scroll', 'mouse', 'focus', 'resize', 'keypress'].includes(proofType) ||
      typeof proofHash !== 'string'
    ) {
      res.statusCode = 400;
      res.end('{"error":"invalid_proof_format"}');
      return;
    }

    const proof: InteractionProof = {
      type: proofType as InteractionProof['type'],
      timestamp: Date.now(),
      data: proofData,
      hash: proofHash,
    };

    this.phantomwall.receiveProof(sessionId, proof);
    res.statusCode = 204;
    res.end();
  }

  private extractSessionId(req: NormalizedRequest): string | null {
    const cookie = req.headers['cookie'];
    if (typeof cookie !== 'string') return null;
    const match = cookie.match(new RegExp(`${PHANTOMWALL_COOKIE}=([a-f0-9]+)`));
    return match?.[1] ?? null;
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

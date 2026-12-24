// ─── Threat Classification ───

export type ThreatLevel = 'none' | 'low' | 'medium' | 'high' | 'critical';

export type BotCategory =
  | 'search_engine'    // Google, Bing, Yandex — legitimate
  | 'ai_scraper'       // GPTBot, ClaudeBot, etc.
  | 'headless_browser' // Puppeteer, Playwright, Selenium
  | 'curl_like'        // Simple HTTP clients
  | 'distributed_bot'  // Rotating proxies, bot farms
  | 'unknown'
  | 'human';

export interface ThreatSignal {
  source: string;
  weight: number;        // 0–1, how much this signal matters
  confidence: number;    // 0–1, how sure we are about this signal
  value: unknown;
  timestamp: number;
}

export interface ThreatAssessment {
  sessionId: string;
  score: number;          // 0–100, higher = more likely bot
  level: ThreatLevel;
  category: BotCategory;
  signals: ThreatSignal[];
  decision: PhantomwallDecision;
  assessedAt: number;
}

// ─── Decision Engine ───

export type PhantomwallAction =
  | 'allow'              // Serve real content normally
  | 'challenge'          // Require proof-of-interaction
  | 'degrade'            // Serve canvas-rendered / fragmented content
  | 'poison'             // Serve plausible but wrong data
  | 'block'              // Hard block (last resort)
  | 'monitor';           // Allow but flag for review

export interface PhantomwallDecision {
  action: PhantomwallAction;
  reason: string;
  confidence: number;
  appliedRules: string[];
}

// ─── Configuration ───

export type ContentMode =
  | 'normal'             // Standard HTML
  | 'canvas'             // Canvas-rendered DOM
  | 'fragmented'         // Encrypted content shards
  | 'hybrid';            // SEO-safe: HTML for verified bots, canvas for others

export interface PhantomwallConfig {
  mode: ContentMode;

  detection: {
    behavioral: boolean;
    fingerprint: boolean;
    rateAnalysis: boolean;
    tlsFingerprint: boolean;
  };

  protection: {
    domShapeshifting: boolean;
    contentFragments: boolean;
    proofOfInteraction: boolean;
    watermarking: boolean;
    poisoning: boolean;
  };

  thresholds: {
    challengeAt: number;    // Score threshold to trigger challenge (default: 40)
    degradeAt: number;      // Score threshold to degrade content (default: 60)
    poisonAt: number;       // Score threshold to poison content (default: 75)
    blockAt: number;        // Score threshold to hard block (default: 90)
  };

  allowlist: AllowlistEntry[];

  seo: {
    allowVerifiedSearchBots: boolean;
    verifyViaDNS: boolean;
    verifyViaASN: boolean;
    allowedBotPatterns: string[];
  };

  logging: {
    level: 'debug' | 'info' | 'warn' | 'error' | 'silent';
    onThreat?: (assessment: ThreatAssessment) => void;
  };
}

export interface AllowlistEntry {
  type: 'ip' | 'cidr' | 'user-agent' | 'asn';
  value: string;
  reason: string;
}

// ─── Session ───

export interface PhantomwallSession {
  id: string;
  ip: string;
  userAgent: string;
  startedAt: number;
  lastActivityAt: number;
  requestCount: number;
  score: number;
  signals: ThreatSignal[];
  interactionProofs: InteractionProof[];
  shapeshiftSeed: string;
  watermarkSeed: string;
}

export interface ClickProofData {
  isTrusted: boolean;
  x: number;
  y: number;
  trailCount: number;
  centerOffsetPx: number;
  dwellMs: number;
  hadPointerDown: boolean;
  hadMouseDown: boolean;
  pointerType?: string;
  timeSinceLoadMs?: number;
  integerCoordsRatio?: number;
  scrolledBeforeClick?: boolean;
  belowFold?: boolean;
}

export interface InteractionProof {
  type: 'scroll' | 'mouse' | 'focus' | 'resize' | 'keypress' | 'click';
  timestamp: number;
  data: unknown;
  hash: string;
}

// ─── Detection Plugin Interface ───

export interface PluginMetrics {
  invocations: number;
  signals: number;
  errors: number;
  totalLatencyMs: number;
}

export interface PluginContext {
  config: Readonly<PhantomwallConfig>;
  getSession(sessionId: string): PhantomwallSession | undefined;
  getStats(): { activeSessions: number; totalEvaluations: number };
}

export interface DetectionPlugin {
  name: string;
  weight: number;
  priority?: number;
  timeoutMs?: number;

  onRegister?(context: PluginContext): void | Promise<void>;
  onRequest?(session: PhantomwallSession, request: PhantomwallRequest): void | Promise<void>;
  analyze(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal | null>;
  onDecision?(session: PhantomwallSession, assessment: ThreatAssessment): void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}

export interface PhantomwallRequest {
  ip: string;
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  tlsFingerprint?: string;
  /** Optional HTTP/2 Akamai-style fingerprint string (SETTINGS|WINDOW_UPDATE|PRIORITY|PSEUDO_ORDER). */
  h2Fingerprint?: string;
  /** Set strictly by a trusted server/edge layer after rDNS/fDNS/ASN verification. */
  verifiedSearchBot?: boolean;
  /** Opt-in flag indicating TLS headers (e.g. x-ja4-hash) come from a trusted proxy. */
  trustTlsHeaders?: boolean;
  body?: unknown;
}

// ─── Middleware ───

export interface PhantomwallMiddlewareResult {
  assessment: ThreatAssessment;
  session: PhantomwallSession;
  headers: Record<string, string>;
  transformContent?: (html: string) => string;
}

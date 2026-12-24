import type {
  PhantomwallConfig,
  PhantomwallSession,
  PhantomwallRequest,
  ThreatAssessment,
  ThreatSignal,
  DetectionPlugin,
  PluginMetrics,
  PluginContext,
  PhantomwallMiddlewareResult,
} from '../types';
import { analyzeBehavior, cleanupBehaviorSession } from '../detection/behavioral';
import { analyzeFingerprint } from '../detection/fingerprint';
import { analyzeRate, trackRequest, cleanupSession as cleanupRateSession } from '../detection/rate-analysis';
import { analyzeTlsFingerprint } from '../detection/tls-fingerprint';
import { analyzeProtocolConsistency } from '../detection/consistency';
import { assessThreat } from '../scoring/scorer';
import { generateSessionId, generateSeed } from '../utils/crypto';

const DEFAULT_CONFIG: PhantomwallConfig = {
  mode: 'hybrid',
  detection: {
    behavioral: true,
    fingerprint: true,
    rateAnalysis: true,
    tlsFingerprint: true,
  },
  protection: {
    domShapeshifting: true,
    contentFragments: false,
    proofOfInteraction: true,
    watermarking: true,
    poisoning: false,
  },
  thresholds: {
    challengeAt: 40,
    degradeAt: 60,
    poisonAt: 75,
    blockAt: 90,
  },
  allowlist: [],
  seo: {
    allowVerifiedSearchBots: true,
    verifyViaDNS: true,
    verifyViaASN: true,
    allowedBotPatterns: ['googlebot', 'bingbot', 'yandexbot'],
  },
  logging: {
    level: 'info',
  },
};

interface RegisteredPlugin {
  plugin: DetectionPlugin;
  metrics: PluginMetrics;
}

const DEFAULT_MAX_SESSIONS = 10_000;

export class Phantomwall {
  private config: PhantomwallConfig;
  private sessions: Map<string, PhantomwallSession> = new Map();
  private sessionById: Map<string, string> = new Map();
  private readonly maxSessions: number;
  private registeredPlugins: RegisteredPlugin[] = [];
  private sessionTTL: number;
  private cleanupInterval: ReturnType<typeof setInterval> | null = null;

  constructor(config: Partial<PhantomwallConfig> = {}, options?: { maxSessions?: number; sessionTTLMs?: number }) {
    this.config = this.mergeConfig(config);
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.sessionTTL = options?.sessionTTLMs ?? 30 * 60 * 1000;
    this.startSessionCleanup();
  }

  private mergeConfig(partial: Partial<PhantomwallConfig>): PhantomwallConfig {
    return {
      ...DEFAULT_CONFIG,
      ...partial,
      detection: { ...DEFAULT_CONFIG.detection, ...partial.detection },
      protection: { ...DEFAULT_CONFIG.protection, ...partial.protection },
      thresholds: { ...DEFAULT_CONFIG.thresholds, ...partial.thresholds },
      seo: { ...DEFAULT_CONFIG.seo, ...partial.seo },
      logging: { ...DEFAULT_CONFIG.logging, ...partial.logging },
      allowlist: partial.allowlist ?? DEFAULT_CONFIG.allowlist,
    };
  }

  private buildPluginContext(): PluginContext {
    return {
      config: this.config,
      getSession: (id: string) => this.getSession(id),
      getStats: () => this.getStats(),
    };
  }

  async use(plugin: DetectionPlugin): Promise<this> {
    if (this.registeredPlugins.some(rp => rp.plugin.name === plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already registered`);
    }

    if (!plugin.name || typeof plugin.analyze !== 'function') {
      throw new Error('Plugin must have a name and an analyze method');
    }

    const registered: RegisteredPlugin = {
      plugin,
      metrics: { invocations: 0, signals: 0, errors: 0, totalLatencyMs: 0 },
    };

    if (plugin.onRegister) {
      try {
        await plugin.onRegister(this.buildPluginContext());
      } catch {
        throw new Error(`Plugin "${plugin.name}" failed during onRegister`);
      }
    }

    this.registeredPlugins.push(registered);
    this.registeredPlugins.sort((a, b) => (b.plugin.priority ?? 0) - (a.plugin.priority ?? 0));

    return this;
  }

  getOrCreateSession(ip: string, userAgent: string): PhantomwallSession {
    const key = `${ip}:${userAgent}`;
    let session = this.sessions.get(key);

    if (session) {
      // LRU promotion: move accessed entry to the tail
      this.sessions.delete(key);
      this.sessions.set(key, session);
    } else {
      if (this.sessions.size >= this.maxSessions) {
        const oldestKey = this.sessions.keys().next().value;
        if (oldestKey !== undefined) {
          const oldest = this.sessions.get(oldestKey);
          if (oldest) {
            cleanupBehaviorSession(oldest.id);
            cleanupRateSession(oldest.id);
            this.sessionById.delete(oldest.id);
          }
          this.sessions.delete(oldestKey);
        }
      }

      session = {
        id: generateSessionId(),
        ip,
        userAgent,
        startedAt: Date.now(),
        lastActivityAt: Date.now(),
        requestCount: 0,
        score: 0,
        signals: [],
        interactionProofs: [],
        shapeshiftSeed: generateSeed(),
        watermarkSeed: generateSeed(),
      };
      this.sessions.set(key, session);
      this.sessionById.set(session.id, key);
    }

    session.lastActivityAt = Date.now();
    session.requestCount++;
    return session;
  }

  /**
   * Hydrates a session fetched from an external SessionStore (e.g. Redis)
   * into the bounded in-memory LRU cache so evaluation stays synchronous & O(1).
   */
  importSession(session: PhantomwallSession): void {
    const key = `${session.ip}:${session.userAgent}`;
    const existing = this.sessions.get(key);
    if (existing) {
      this.sessions.delete(key);
      this.sessionById.delete(existing.id);
    } else if (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = this.sessions.get(oldestKey);
        if (oldest) {
          cleanupBehaviorSession(oldest.id);
          cleanupRateSession(oldest.id);
          this.sessionById.delete(oldest.id);
        }
        this.sessions.delete(oldestKey);
      }
    }
    this.sessions.set(key, session);
    this.sessionById.set(session.id, key);
  }

  async evaluate(request: PhantomwallRequest): Promise<PhantomwallMiddlewareResult> {
    const ua = (request.headers['user-agent'] ?? '') as string;
    const session = this.getOrCreateSession(request.ip, ua);

    if (this.isAllowlisted(request)) {
      const assessment = assessThreat(session, [], this.config);
      assessment.decision = { action: 'allow', reason: 'Allowlisted', confidence: 1, appliedRules: ['allowlist'] };
      return this.buildResult(assessment, session);
    }

    if (this.config.seo.allowVerifiedSearchBots && this.isVerifiedSearchBot(request)) {
      const assessment = assessThreat(session, [], this.config);
      assessment.decision = { action: 'allow', reason: 'Verified search engine bot', confidence: 1, appliedRules: ['verified_search_bot'] };
      assessment.category = 'search_engine';
      return this.buildResult(assessment, session);
    }

    // Fire onRequest hooks
    await this.fireOnRequest(session, request);

    const signals: ThreatSignal[] = [];

    if (this.config.detection.fingerprint) {
      const sig = analyzeFingerprint(request);
      if (sig) signals.push(sig);
      const consistencySig = analyzeProtocolConsistency(request);
      if (consistencySig) signals.push(consistencySig);
    }

    if (this.config.detection.tlsFingerprint) {
      const sig = analyzeTlsFingerprint(request);
      if (sig) signals.push(sig);
    }

    if (this.config.detection.rateAnalysis) {
      trackRequest(session.id, request.url);
      const sig = analyzeRate(session);
      if (sig) signals.push(sig);
    }

    if (this.config.detection.behavioral) {
      const sig = analyzeBehavior(session);
      if (sig) signals.push(sig);
    }

    // Run plugins with error isolation and timeout
    const pluginSignals = await this.runPlugins(session, request);
    signals.push(...pluginSignals);

    session.signals = signals;
    const assessment = assessThreat(session, signals, this.config);
    session.score = assessment.score;

    // Fire onDecision hooks
    await this.fireOnDecision(session, assessment);

    if (this.config.logging.onThreat && assessment.score > 0) {
      this.config.logging.onThreat(assessment);
    }

    return this.buildResult(assessment, session);
  }

  private async fireOnRequest(session: PhantomwallSession, request: PhantomwallRequest): Promise<void> {
    for (const rp of this.registeredPlugins) {
      if (rp.plugin.onRequest) {
        try {
          await rp.plugin.onRequest(session, request);
        } catch {
          rp.metrics.errors++;
        }
      }
    }
  }

  private async runPlugins(session: PhantomwallSession, request: PhantomwallRequest): Promise<ThreatSignal[]> {
    const results: ThreatSignal[] = [];

    const tasks = this.registeredPlugins.map(async (rp) => {
      const start = Date.now();
      rp.metrics.invocations++;

      try {
        const timeoutMs = rp.plugin.timeoutMs ?? 5000;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const signal = await Promise.race([
          rp.plugin.analyze(session, request),
          new Promise<null>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Plugin "${rp.plugin.name}" timed out after ${timeoutMs}ms`)),
              timeoutMs,
            );
          }),
        ]).finally(() => {
          if (timer !== undefined) clearTimeout(timer);
        });

        rp.metrics.totalLatencyMs += Date.now() - start;

        if (signal) {
          rp.metrics.signals++;
          return signal;
        }
      } catch {
        rp.metrics.errors++;
        rp.metrics.totalLatencyMs += Date.now() - start;
      }
      return null;
    });

    const settled = await Promise.allSettled(tasks);
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value) {
        results.push(result.value);
      }
    }

    return results;
  }

  private async fireOnDecision(session: PhantomwallSession, assessment: ThreatAssessment): Promise<void> {
    for (const rp of this.registeredPlugins) {
      if (rp.plugin.onDecision) {
        try {
          await rp.plugin.onDecision(session, assessment);
        } catch {
          rp.metrics.errors++;
        }
      }
    }
  }

  receiveProof(sessionId: string, proof: PhantomwallSession['interactionProofs'][number]): void {
    const session = this.getSession(sessionId);
    if (!session) return;
    session.interactionProofs.push(proof);
    if (session.interactionProofs.length > 200) {
      session.interactionProofs.splice(0, session.interactionProofs.length - 200);
    }
  }

  getPluginMetrics(): Record<string, PluginMetrics> {
    const metrics: Record<string, PluginMetrics> = {};
    for (const rp of this.registeredPlugins) {
      metrics[rp.plugin.name] = { ...rp.metrics };
    }
    return metrics;
  }

  removePlugin(name: string): boolean {
    const idx = this.registeredPlugins.findIndex(rp => rp.plugin.name === name);
    if (idx === -1) return false;

    const [removed] = this.registeredPlugins.splice(idx, 1);
    if (removed.plugin.onDestroy) {
      Promise.resolve(removed.plugin.onDestroy()).catch(() => {});
    }
    return true;
  }

  async destroy(): Promise<void> {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }

    for (const rp of this.registeredPlugins) {
      if (rp.plugin.onDestroy) {
        try {
          await rp.plugin.onDestroy();
        } catch {
          // ignore
        }
      }
    }

    for (const session of this.sessions.values()) {
      cleanupBehaviorSession(session.id);
      cleanupRateSession(session.id);
    }

    this.registeredPlugins = [];
    this.sessions.clear();
    this.sessionById.clear();
  }

  private isAllowlisted(request: PhantomwallRequest): boolean {
    for (const entry of this.config.allowlist) {
      if (entry.type === 'ip' && request.ip === entry.value) return true;
      if (entry.type === 'user-agent') {
        const ua = request.headers['user-agent'];
        if (typeof ua === 'string' && ua.includes(entry.value)) return true;
      }
    }
    return false;
  }

  private isVerifiedSearchBot(request: PhantomwallRequest): boolean {
    // Never trust raw User-Agent strings; require explicit verification
    // performed by a trusted server/edge layer (rDNS/fDNS/ASN).
    return request.verifiedSearchBot === true;
  }

  private buildResult(assessment: ThreatAssessment, session: PhantomwallSession): PhantomwallMiddlewareResult {
    const headers: Record<string, string> = {
      'x-phantomwall-session': session.id,
      'x-phantomwall-action': assessment.decision.action,
    };

    return {
      assessment,
      session,
      headers,
    };
  }

  private startSessionCleanup(): void {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, session] of this.sessions) {
        if (now - session.lastActivityAt > this.sessionTTL) {
          cleanupBehaviorSession(session.id);
          cleanupRateSession(session.id);
          this.sessionById.delete(session.id);
          this.sessions.delete(key);
        }
      }
    }, 60_000);

    if (typeof this.cleanupInterval === 'object' && 'unref' in this.cleanupInterval) {
      (this.cleanupInterval as { unref(): void }).unref();
    }
  }

  getSession(sessionId: string): PhantomwallSession | undefined {
    const key = this.sessionById.get(sessionId);
    if (key !== undefined) {
      const session = this.sessions.get(key);
      if (session && session.id === sessionId) return session;
      this.sessionById.delete(sessionId);
    }
    for (const session of this.sessions.values()) {
      if (session.id === sessionId) return session;
    }
    return undefined;
  }

  getConfig(): Readonly<PhantomwallConfig> {
    return this.config;
  }

  getStats(): { activeSessions: number; totalEvaluations: number } {
    let totalEvaluations = 0;
    for (const session of this.sessions.values()) {
      totalEvaluations += session.requestCount;
    }
    return { activeSessions: this.sessions.size, totalEvaluations };
  }
}

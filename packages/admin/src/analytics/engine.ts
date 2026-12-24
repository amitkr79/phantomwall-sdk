import { createHash } from 'crypto';

export interface ThreatEventRecord {
  id: string;
  sessionId: string;
  ipKey: string;
  url: string;
  action: 'allow' | 'monitor' | 'challenge' | 'degrade' | 'poison' | 'block';
  score: number;
  category: string;
  signals: string[];
  timestamp: number;
}

export interface FalsePositiveReport {
  sessionId: string;
  url: string;
  reason?: string;
  timestamp: number;
}

export interface WatermarkHitRecord {
  sessionId: string | null;
  confidence: number;
  source: string;
  samplePreview: string;
  timestamp: number;
}

export interface PoisonMetricRecord {
  sessionId: string;
  strategies: string[];
  originalHash: string;
  poisonedHash: string;
  timestamp: number;
}

export interface AnalyticsEngineOptions {
  /** Data retention period in ms. Default: 30 days. */
  retentionMs?: number;
  /** Store raw IPs only when explicitly enabled (GDPR default: false). */
  storeRawIPs?: boolean;
  /** Hash salt for IP anonymization. */
  ipSalt?: string;
  /** Reported service uptime ratio (0..1). Default: 1.0. */
  uptimeRatio?: number;
}

const DEFAULT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function topN(counts: Map<string, number>, n = 10): Array<{ key: string; count: number }> {
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));
}

function csvEscape(val: string | number): string {
  const s = String(val);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export class AnalyticsEngine {
  private readonly retentionMs: number;
  private readonly storeRawIPs: boolean;
  private readonly ipSalt: string;
  private readonly uptimeRatio: number;
  private events: ThreatEventRecord[] = [];
  private falsePositives: FalsePositiveReport[] = [];
  private watermarkHits: WatermarkHitRecord[] = [];
  private poisonEvents: PoisonMetricRecord[] = [];
  private seq = 0;

  constructor(options: AnalyticsEngineOptions = {}) {
    this.retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
    this.storeRawIPs = options.storeRawIPs ?? false;
    this.ipSalt = options.ipSalt ?? 'phantomwall-gdpr-salt';
    this.uptimeRatio = options.uptimeRatio ?? 1;
  }

  hashIp(ip: string): string {
    return this.storeRawIPs
      ? ip
      : createHash('sha256').update(`${this.ipSalt}:${ip}`).digest('hex').slice(0, 16);
  }

  recordEvent(input: Omit<ThreatEventRecord, 'id' | 'ipKey'> & { ip: string }): ThreatEventRecord {
    this.prune();
    const record: ThreatEventRecord = {
      id: `ev_${++this.seq}`,
      sessionId: input.sessionId,
      ipKey: this.hashIp(input.ip),
      url: input.url,
      action: input.action,
      score: input.score,
      category: input.category,
      signals: input.signals,
      timestamp: input.timestamp,
    };
    this.events.push(record);
    return record;
  }

  reportFalsePositive(report: Omit<FalsePositiveReport, 'timestamp'> & { timestamp?: number }): FalsePositiveReport {
    const entry: FalsePositiveReport = {
      sessionId: report.sessionId,
      url: report.url,
      reason: report.reason,
      timestamp: report.timestamp ?? Date.now(),
    };
    this.falsePositives.push(entry);
    return entry;
  }

  recordWatermarkHit(hit: Omit<WatermarkHitRecord, 'timestamp'> & { timestamp?: number }): void {
    this.watermarkHits.push({ ...hit, timestamp: hit.timestamp ?? Date.now() });
  }

  getWatermarkHits(): readonly WatermarkHitRecord[] {
    this.prune();
    return this.watermarkHits;
  }

  recordPoisonEvent(ev: Omit<PoisonMetricRecord, 'timestamp'> & { timestamp?: number }): void {
    this.poisonEvents.push({ ...ev, timestamp: ev.timestamp ?? Date.now() });
  }

  getPoisonMetrics(): {
    totalPoisoned: number;
    strategyDistribution: Record<string, number>;
    estimatedCorruptionRate: number;
    recentEvents: readonly PoisonMetricRecord[];
  } {
    this.prune();
    const dist: Record<string, number> = {};
    for (const ev of this.poisonEvents) {
      for (const s of ev.strategies) dist[s] = (dist[s] ?? 0) + 1;
    }
    const totalBotActions = this.events.filter(e => e.action === 'block' || e.action === 'poison' || e.action === 'degrade').length;
    const estimatedCorruptionRate = totalBotActions > 0 ? this.poisonEvents.length / totalBotActions : 0;
    return {
      totalPoisoned: this.poisonEvents.length,
      strategyDistribution: dist,
      estimatedCorruptionRate: Number(estimatedCorruptionRate.toFixed(4)),
      recentEvents: this.poisonEvents.slice(-50),
    };
  }

  getThreats(options: { page?: number; limit?: number; action?: string } = {}): {
    total: number;
    page: number;
    limit: number;
    items: ThreatEventRecord[];
  } {
    this.prune();
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(200, Math.max(1, options.limit ?? 25));
    const filtered = options.action
      ? this.events.filter(e => e.action === options.action)
      : this.events;
    const start = (page - 1) * limit;
    return {
      total: filtered.length,
      page,
      limit,
      items: filtered.slice(start, start + limit),
    };
  }

  /**
   * GDPR erasure: removes all records associated with a session ID, raw IP, or hashed IP.
   */
  deleteSubjectData(identifier: string): number {
    const hashed = createHash('sha256').update(`${this.ipSalt}:${identifier}`).digest('hex').slice(0, 16);
    const before = this.events.length + this.falsePositives.length + this.watermarkHits.length + this.poisonEvents.length;

    this.events = this.events.filter(e => e.sessionId !== identifier && e.ipKey !== identifier && e.ipKey !== hashed);
    this.falsePositives = this.falsePositives.filter(f => f.sessionId !== identifier);
    this.watermarkHits = this.watermarkHits.filter(w => w.sessionId !== identifier);
    this.poisonEvents = this.poisonEvents.filter(p => p.sessionId !== identifier);

    const after = this.events.length + this.falsePositives.length + this.watermarkHits.length + this.poisonEvents.length;
    return before - after;
  }

  getSummary() {
    this.prune();
    let bots = 0;
    let humans = 0;
    const blockedIps = new Map<string, number>();
    const categories = new Map<string, number>();
    const urls = new Map<string, number>();
    const rules = new Map<string, number>();
    const hourly = new Map<string, { bots: number; humans: number }>();

    for (const ev of this.events) {
      const isBot = ev.action === 'block' || ev.action === 'poison' || ev.action === 'degrade' || ev.score >= 60;
      if (isBot) bots++;
      else humans++;

      const hourKey = new Date(ev.timestamp).toISOString().slice(0, 13) + ':00Z';
      const bucket = hourly.get(hourKey) ?? { bots: 0, humans: 0 };
      if (isBot) bucket.bots++;
      else bucket.humans++;
      hourly.set(hourKey, bucket);

      if (ev.action === 'block') blockedIps.set(ev.ipKey, (blockedIps.get(ev.ipKey) ?? 0) + 1);
      if (ev.category && ev.category !== 'unknown') categories.set(ev.category, (categories.get(ev.category) ?? 0) + 1);
      urls.set(ev.url, (urls.get(ev.url) ?? 0) + 1);
      for (const sig of ev.signals) rules.set(sig, (rules.get(sig) ?? 0) + 1);
    }

    const total = bots + humans;
    const fpRate = total > 0 ? Math.min(1, this.falsePositives.length / total) : 0;
    const botRatio = total > 0 ? bots / total : 0;
    const effectivenessScore = Number(((bots > 0 ? 1 : 0) * (1 - fpRate) * this.uptimeRatio * 100).toFixed(2));

    return {
      totalRequests: total,
      bots,
      humans,
      botRatio: Number(botRatio.toFixed(4)),
      falsePositiveCount: this.falsePositives.length,
      falsePositiveRate: Number(fpRate.toFixed(4)),
      effectivenessScore,
      timeSeriesHourly: Array.from(hourly.entries()).map(([hour, counts]) => ({ hour, ...counts })),
      topBlockedIps: topN(blockedIps, 10),
      topCategories: topN(categories, 10),
      topTargetedUrls: topN(urls, 10),
      topTriggeredRules: topN(rules, 10),
    };
  }

  exportAnalytics(format: 'json' | 'csv' = 'json'): string {
    const summary = this.getSummary();
    if (format === 'json') {
      return JSON.stringify(summary, null, 2);
    }

    const rows = [
      'id,timestamp,sessionId,ipKey,url,action,score,category,signals',
      ...this.events.map(e =>
        [
          e.id,
          new Date(e.timestamp).toISOString(),
          e.sessionId,
          e.ipKey,
          e.url,
          e.action,
          e.score,
          e.category,
          e.signals.join(';'),
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    return rows.join('\n') + '\n';
  }

  prune(now = Date.now()): void {
    const cutoff = now - this.retentionMs;
    this.events = this.events.filter(e => e.timestamp >= cutoff);
    this.falsePositives = this.falsePositives.filter(f => f.timestamp >= cutoff);
    this.watermarkHits = this.watermarkHits.filter(w => w.timestamp >= cutoff);
    this.poisonEvents = this.poisonEvents.filter(p => p.timestamp >= cutoff);
  }
}

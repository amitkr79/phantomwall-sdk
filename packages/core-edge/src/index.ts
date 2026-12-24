/**
 * Zero-Node-dependency edge core using Web Standards APIs only:
 * crypto.subtle, Uint8Array, TextEncoder, Headers, Request, Response.
 */

export type EdgeAction = 'allow' | 'monitor' | 'challenge' | 'degrade' | 'poison' | 'block';
export type EdgeThreatLevel = 'none' | 'low' | 'medium' | 'high' | 'critical';

export interface EdgeFingerprintEntry {
  id: string;
  name: string;
  category: string;
  patterns: {
    userAgent: string[];
    headers: Record<string, string>;
  };
  confidence: number;
  source?: string;
}

export interface EdgeSignal {
  source: string;
  weight: number;
  confidence: number;
  score: number;
  category?: string;
}

export interface EdgeAssessment {
  sessionId: string;
  score: number;
  level: EdgeThreatLevel;
  category: string;
  action: EdgeAction;
  signals: EdgeSignal[];
  headers: Record<string, string>;
}

export interface EdgeSessionStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds?: number): Promise<void>;
}

export interface EdgeThresholds {
  challengeAt: number;
  degradeAt: number;
  poisonAt: number;
  blockAt: number;
}

export interface EdgeConfig {
  fingerprints?: EdgeFingerprintEntry[];
  thresholds?: Partial<EdgeThresholds>;
  enablePoison?: boolean;
  enablePoI?: boolean;
  sessionStore?: EdgeSessionStore;
}

const DEFAULT_THRESHOLDS: EdgeThresholds = {
  challengeAt: 40,
  degradeAt: 60,
  poisonAt: 75,
  blockAt: 90,
};

const KNOWN_BOT_JA4: Record<string, string> = {
  a0e9f5d64349fb13: 'puppeteer',
  cd08e31494f9531f: 'playwright',
  '9e10692f1b7f7822': 'selenium',
  e7d705a3286e19ea: 'python-requests',
  b32309a26951912b: 'golang-net-http',
  '3b5074b1b5d032e5': 'node-fetch',
  '48d6f7e82a93b1c0': 'headless-chrome',
  '5c7e8f9a3b04c2d1': 'curl',
  '6d8f9a0b4c15d3e2': 'wget',
  '7e9a0b1c5d26e4f3': 'scrapy',
};

const TLS_HEADERS = [
  'x-ja4-hash',
  'x-ja3-hash',
  'x-tls-fingerprint',
  'cf-ja3-hash',
  'x-forwarded-tls-fingerprint',
];

const DEFAULT_FINGERPRINTS: EdgeFingerprintEntry[] = [
  { id: 'gptbot', name: 'GPTBot', category: 'ai_scraper', patterns: { userAgent: ['GPTBot'], headers: { accept: 'text/html' } }, confidence: 0.95 },
  { id: 'claudebot', name: 'ClaudeBot', category: 'ai_scraper', patterns: { userAgent: ['ClaudeBot'], headers: {} }, confidence: 0.95 },
  { id: 'ccbot', name: 'CCBot', category: 'ai_scraper', patterns: { userAgent: ['CCBot'], headers: {} }, confidence: 0.9 },
  { id: 'bytespider', name: 'Bytespider', category: 'ai_scraper', patterns: { userAgent: ['Bytespider'], headers: {} }, confidence: 0.9 },
  { id: 'perplexitybot', name: 'PerplexityBot', category: 'ai_scraper', patterns: { userAgent: ['PerplexityBot'], headers: {} }, confidence: 0.95 },
  { id: 'curl', name: 'curl', category: 'curl_like', patterns: { userAgent: ['curl/'], headers: {} }, confidence: 0.85 },
  { id: 'python-requests', name: 'python-requests', category: 'curl_like', patterns: { userAgent: ['python-requests/'], headers: {} }, confidence: 0.85 },
  { id: 'headless-chrome', name: 'HeadlessChrome', category: 'headless_browser', patterns: { userAgent: ['HeadlessChrome'], headers: {} }, confidence: 0.92 },
  { id: 'puppeteer', name: 'Puppeteer', category: 'headless_browser', patterns: { userAgent: ['Puppeteer'], headers: {} }, confidence: 0.9 },
  { id: 'playwright', name: 'Playwright', category: 'headless_browser', patterns: { userAgent: ['Playwright'], headers: {} }, confidence: 0.9 },
];

export function computeEdgeScore(signals: EdgeSignal[]): number {
  if (signals.length === 0) return 0;
  let weightedSum = 0;
  let totalWeight = 0;
  for (const s of signals) {
    const eff = s.weight * s.confidence;
    weightedSum += s.score * eff;
    totalWeight += eff;
  }
  if (totalWeight === 0) return 0;
  const base = (weightedSum / totalWeight) * 100;
  const mult = Math.min(1.3, 1 + (signals.length - 1) * 0.1);
  return Math.min(100, Math.round(base * mult));
}

export function classifyEdgeThreat(score: number): EdgeThreatLevel {
  if (score >= 90) return 'critical';
  if (score >= 70) return 'high';
  if (score >= 45) return 'medium';
  if (score >= 20) return 'low';
  return 'none';
}

export function decideEdgeAction(
  score: number,
  thresholds: EdgeThresholds,
  enablePoison: boolean,
  enablePoI: boolean,
  signals: EdgeSignal[],
): EdgeAction {
  if (signals.length === 0 && score === 0) return 'allow';
  if (score >= thresholds.blockAt) return 'block';
  if (score >= thresholds.poisonAt && enablePoison) return 'poison';
  if (score >= thresholds.degradeAt) return 'degrade';
  if (score >= thresholds.challengeAt && enablePoI) return 'challenge';
  if (score >= 15) return 'monitor';
  return 'allow';
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function randomEdgeSessionId(): string {
  const buf = new Uint8Array(16);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/**
 * WebCrypto HMAC-SHA256 signing (zero Node.js crypto dependency).
 */
export async function signEdgeHmac(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Constant-time hex HMAC comparison using pure Uint8Array XOR accumulation.
 */
export async function verifyEdgeHmac(secret: string, data: string, presentedHex: string): Promise<boolean> {
  const expected = await signEdgeHmac(secret, data);
  if (expected.length !== presentedHex.length || expected.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ presentedHex.charCodeAt(i);
  }
  return diff === 0;
}

export class EdgePhantomwall {
  private entries: EdgeFingerprintEntry[];
  private readonly thresholds: EdgeThresholds;
  private readonly enablePoison: boolean;
  private readonly enablePoI: boolean;
  private readonly sessionStore?: EdgeSessionStore;

  constructor(config: EdgeConfig = {}) {
    this.entries = config.fingerprints ?? DEFAULT_FINGERPRINTS;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...config.thresholds };
    this.enablePoison = config.enablePoison ?? false;
    this.enablePoI = config.enablePoI ?? true;
    this.sessionStore = config.sessionStore;
  }

  updateFingerprints(entries: EdgeFingerprintEntry[]): void {
    this.entries = entries;
  }

  evaluateHeaders(headers: Record<string, string>, sessionId?: string): EdgeAssessment {
    const norm: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      norm[k.toLowerCase()] = v;
    }

    const sid = sessionId ?? randomEdgeSessionId();
    const signals: EdgeSignal[] = [];
    const ua = (norm['user-agent'] ?? '').toLowerCase();

    if (ua) {
      let best: EdgeFingerprintEntry | null = null;
      for (const entry of this.entries) {
        if (entry.patterns.userAgent.some(p => ua.includes(p.toLowerCase()))) {
          if (!best || entry.confidence > best.confidence) best = entry;
        }
      }
      if (best) {
        let conf = best.confidence;
        for (const [hdr, expected] of Object.entries(best.patterns.headers)) {
          const actual = (norm[hdr.toLowerCase()] ?? '').toLowerCase();
          if (actual && !actual.includes(expected.toLowerCase())) {
            conf *= 0.8;
            break;
          }
        }
        const weight = best.category === 'search_engine' ? 0.5 : 1.0;
        signals.push({
          source: `fingerprint:known_bot:${best.category}`,
          weight,
          confidence: conf,
          score: weight,
          category: best.category,
        });
      }
    }

    for (const hdr of TLS_HEADERS) {
      const fp = (norm[hdr] ?? '').trim().toLowerCase();
      if (!fp) continue;
      if (fp in KNOWN_BOT_JA4) {
        signals.push({
          source: 'tls:known_bot',
          weight: 0.9,
          confidence: 0.95,
          score: 0.9,
          category: 'headless_browser',
        });
      }
      break;
    }

    const score = computeEdgeScore(signals);
    const level = classifyEdgeThreat(score);
    const action = decideEdgeAction(score, this.thresholds, this.enablePoison, this.enablePoI, signals);
    const category = signals[0]?.category ?? (score >= 40 ? 'unknown' : 'human');

    return {
      sessionId: sid,
      score,
      level,
      category,
      action,
      signals,
      headers: {
        'X-Phantomwall-Session': sid,
        'X-Phantomwall-Score': String(score),
        'X-Phantomwall-Action': action,
      },
    };
  }

  async evaluateRequest(request: Request): Promise<EdgeAssessment> {
    const hdrs: Record<string, string> = {};
    request.headers.forEach((value: string, key: string) => {
      hdrs[key] = value;
    });
    const assessment = this.evaluateHeaders(hdrs);
    if (this.sessionStore) {
      try {
        await this.sessionStore.put(`pw:${assessment.sessionId}`, String(assessment.score), 1800);
      } catch {
        // KV failure must not break edge request path (fail open)
      }
    }
    return assessment;
  }
}

export { createCloudflareWorkerHandler } from './adapters/cloudflare';
export { createVercelEdgeMiddleware } from './adapters/vercel-edge';
export { createCloudFrontHandler, type CloudFrontRequestEvent } from './adapters/cloudfront';
export { createDenoHandler } from './adapters/deno';

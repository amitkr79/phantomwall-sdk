import type { PhantomwallRequest, ThreatSignal, BotCategory } from '../types';
import { hash } from '../utils/crypto';
import { PatternTrie } from './trie';
import fingerprintData from '../data/fingerprints.json';

interface FingerprintEntry {
  id: string;
  name: string;
  category: BotCategory;
  patterns: {
    userAgent: string[];
    headers: Record<string, string>;
  };
  confidence: number;
  source: string;
}

interface FingerprintDatabase {
  version: string;
  updatedAt: string;
  entries: FingerprintEntry[];
}

const BROWSER_HEADER_ORDER: Record<string, string[]> = {
  chrome: ['host', 'connection', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'upgrade-insecure-requests', 'user-agent', 'accept'],
  firefox: ['host', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'connection'],
  safari: ['host', 'accept', 'user-agent', 'accept-language', 'accept-encoding', 'connection'],
};

const HEADLESS_SIGNALS = [
  { header: 'sec-ch-ua', pattern: /headlesschrome/i, weight: 0.9 },
  { header: 'sec-ch-ua-platform', pattern: /^""$/i, weight: 0.6 },
];

let trie = new PatternTrie<FingerprintEntry>();
let entries: FingerprintEntry[] = [];

function loadDatabase(db: FingerprintDatabase): void {
  trie = new PatternTrie<FingerprintEntry>();
  entries = db.entries as FingerprintEntry[];
  for (const entry of entries) {
    for (const pattern of entry.patterns.userAgent) {
      trie.insert(pattern, entry);
    }
  }
}

loadDatabase(fingerprintData as FingerprintDatabase);

export function updateFingerprints(newEntries: FingerprintEntry[]): void {
  const db: FingerprintDatabase = {
    version: fingerprintData.version,
    updatedAt: new Date().toISOString().slice(0, 10),
    entries: newEntries,
  };
  loadDatabase(db);
}

export function analyzeFingerprint(request: PhantomwallRequest): ThreatSignal | null {
  const signals: Array<{ key: string; score: number }> = [];
  const ua = normalizeHeader(request.headers['user-agent']);

  const matches = trie.search(ua);
  if (matches.length > 0) {
    const best = matches.reduce((a, b) => (a.confidence > b.confidence ? a : b));

    let headerMatch = true;
    for (const [hdr, expected] of Object.entries(best.patterns.headers)) {
      const actual = normalizeHeader(request.headers[hdr]);
      if (actual && !actual.includes(expected.toLowerCase())) {
        headerMatch = false;
        break;
      }
    }

    return {
      source: `fingerprint:known_bot:${best.category}`,
      weight: best.category === 'search_engine' ? 0.5 : 1.0,
      confidence: headerMatch ? best.confidence : best.confidence * 0.8,
      value: {
        botId: best.id,
        botName: best.name,
        category: best.category,
        userAgent: ua,
      },
      timestamp: Date.now(),
    };
  }

  for (const signal of HEADLESS_SIGNALS) {
    const headerVal = normalizeHeader(request.headers[signal.header]);
    if (headerVal && signal.pattern.test(headerVal)) {
      signals.push({ key: `headless:${signal.header}`, score: signal.weight });
    }
  }

  const headerOrderScore = analyzeHeaderOrder(request);
  if (headerOrderScore > 0.3) {
    signals.push({ key: 'header_order_anomaly', score: headerOrderScore });
  }

  if (!request.headers['accept-language']) {
    signals.push({ key: 'missing_accept_language', score: 0.4 });
  }
  if (!request.headers['accept-encoding']) {
    signals.push({ key: 'missing_accept_encoding', score: 0.3 });
  }
  if (!request.headers['sec-fetch-mode'] && /chrome/i.test(ua)) {
    signals.push({ key: 'missing_sec_fetch_chrome', score: 0.5 });
  }

  const connection = normalizeHeader(request.headers['connection']);
  if (connection === 'close') {
    signals.push({ key: 'connection_close', score: 0.3 });
  }

  if (signals.length === 0) return null;

  return {
    source: 'fingerprint:composite',
    weight: 0.7,
    confidence: Math.min(0.9, signals.length * 0.2),
    value: {
      signals,
      category: inferCategory(signals),
      fingerprintHash: hash(JSON.stringify(request.headers)),
    },
    timestamp: Date.now(),
  };
}

function inferCategory(signals: Array<{ key: string; score: number }>): BotCategory {
  for (const s of signals) {
    if (s.key.startsWith('headless:')) return 'headless_browser';
  }
  if (signals.some(s => s.key === 'missing_accept_language' || s.key === 'missing_accept_encoding')) {
    return 'curl_like';
  }
  return 'unknown';
}

function normalizeHeader(value: string | string[] | undefined): string {
  if (value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ').toLowerCase();
  return value.toLowerCase();
}

function isAlphabeticallySorted(keys: string[]): boolean {
  for (let i = 1; i < keys.length; i++) {
    if (keys[i - 1]! > keys[i]!) return false;
  }
  return true;
}

function analyzeHeaderOrder(request: PhantomwallRequest): number {
  const headers = Object.keys(request.headers).map(h => h.toLowerCase());
  // Platform-agnostic guard: Fetch API Headers(), HTTP/2+, and reverse proxies
  // normalize/alphabetize header order and typically strip hop-by-hop `connection`.
  // Only score header order when raw HTTP/1.1 client header order appears intact.
  if (headers.length >= 4 && isAlphabeticallySorted(headers)) return 0;
  if (headers.includes('x-forwarded-for') && !headers.includes('connection')) return 0;

  const ua = normalizeHeader(request.headers['user-agent']);

  let browser: string | null = null;
  if (/chrome/.test(ua) && !/edg/.test(ua)) browser = 'chrome';
  else if (/firefox/.test(ua)) browser = 'firefox';
  else if (/safari/.test(ua) && !/chrome/.test(ua)) browser = 'safari';

  if (!browser || !BROWSER_HEADER_ORDER[browser]) return 0;

  const expected = BROWSER_HEADER_ORDER[browser]!;
  let matchedInOrder = 0;
  let lastIndex = -1;

  for (const h of expected) {
    const idx = headers.indexOf(h);
    if (idx > lastIndex) {
      matchedInOrder++;
      lastIndex = idx;
    }
  }

  return 1 - matchedInOrder / expected.length;
}

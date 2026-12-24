import type { PhantomwallRequest, ThreatSignal } from '../types';

interface JA4Parsed {
  protocol: string;
  tlsVersion: string;
  sni: string;
  cipherCount: number;
  extensionCount: number;
  cipherHash: string;
  extensionHash: string;
}

interface BrowserProfile {
  name: string;
  ja4Prefixes: string[];
  cipherHashes: Set<string>;
}

const BROWSER_PROFILES: BrowserProfile[] = [
  {
    name: 'Chrome 120+',
    ja4Prefixes: ['t13d', 't12d'],
    cipherHashes: new Set(['a0e9f5d6', 'b32309a2', 'c5a1d8e3', '7f92bc40']),
  },
  {
    name: 'Chrome 110-119',
    ja4Prefixes: ['t13d', 't12d'],
    cipherHashes: new Set(['d4e8c291', 'e7d705a3', 'f8b3a1c4']),
  },
  {
    name: 'Chrome 100-109',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['91b4e2d5', 'a3c7f8b1']),
  },
  {
    name: 'Firefox 120+',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['1b5d032e', '2c6e143f', '3d7f2540']),
  },
  {
    name: 'Firefox 110-119',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['4e8f3651', '5f9a4762']),
  },
  {
    name: 'Firefox 100-109',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['6a0b5873', '7b1c6984']),
  },
  {
    name: 'Safari 17+',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['8c2d7a95', '9d3e8ba6']),
  },
  {
    name: 'Safari 16',
    ja4Prefixes: ['t13d', 't12d'],
    cipherHashes: new Set(['ae4f9cb7', 'bf5a0dc8']),
  },
  {
    name: 'Safari 15',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['c06bed91', 'd17cfe02']),
  },
  {
    name: 'Edge 120+',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['e28d0f13', 'f39e1a24']),
  },
  {
    name: 'Edge 110-119',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['049f2b35', '15ac3d46']),
  },
  {
    name: 'Edge 100-109',
    ja4Prefixes: ['t13d'],
    cipherHashes: new Set(['26bd4e57', '37ce5f68']),
  },
];

const KNOWN_BOT_JA4: Map<string, string> = new Map([
  ['a0e9f5d64349fb13', 'puppeteer'],
  ['cd08e31494f9531f', 'playwright'],
  ['9e10692f1b7f7822', 'selenium'],
  ['e7d705a3286e19ea', 'python-requests'],
  ['b32309a26951912b', 'golang-net-http'],
  ['3b5074b1b5d032e5', 'node-fetch'],
  ['48d6f7e82a93b1c0', 'headless-chrome'],
  ['5c7e8f9a3b04c2d1', 'curl'],
  ['6d8f9a0b4c15d3e2', 'wget'],
  ['7e9a0b1c5d26e4f3', 'scrapy'],
]);

const TLS_HEADER_NAMES = [
  'x-ja4-hash',
  'x-ja3-hash',
  'x-tls-fingerprint',
  'cf-ja3-hash',
  'x-forwarded-tls-fingerprint',
] as const;

export function analyzeTlsFingerprint(request: PhantomwallRequest): ThreatSignal | null {
  const fp = extractFingerprint(request);
  if (!fp) return null;

  const knownBot = KNOWN_BOT_JA4.get(fp);
  if (knownBot) {
    return {
      source: 'tls:known_bot',
      weight: 0.9,
      confidence: 0.95,
      value: { fingerprint: fp, identifiedAs: knownBot },
      timestamp: Date.now(),
    };
  }

  const parsed = parseJA4(fp);
  if (!parsed) {
    const distance = computeRawDistance(fp);
    if (distance > 0.7) {
      return {
        source: 'tls:anomalous_fingerprint',
        weight: 0.5,
        confidence: 0.4,
        value: { fingerprint: fp, distance },
        timestamp: Date.now(),
      };
    }
    return null;
  }

  const browserMatch = matchBrowserProfile(parsed);
  if (browserMatch) return null;

  const score = computeAnomalyScore(parsed);
  if (score < 0.3) return null;

  return {
    source: 'tls:suspicious_fingerprint',
    weight: 0.6,
    confidence: Math.min(0.8, score),
    value: {
      fingerprint: fp,
      anomalyScore: score,
      tlsVersion: parsed.tlsVersion,
    },
    timestamp: Date.now(),
  };
}

function extractFingerprint(request: PhantomwallRequest): string | null {
  if (request.tlsFingerprint) return request.tlsFingerprint;
  if (request.trustTlsHeaders !== true) return null;

  for (const header of TLS_HEADER_NAMES) {
    const value = request.headers[header];
    if (typeof value === 'string' && value.length > 0) return value;
  }

  return null;
}

function parseJA4(fp: string): JA4Parsed | null {
  const parts = fp.split('_');
  if (parts.length !== 3) return null;

  const prefix = parts[0]!;
  if (prefix.length < 5) return null;

  const protocol = prefix[0]!;
  const tlsVersion = prefix.slice(1, 3);
  const sni = prefix[3]!;
  const countPart = prefix.slice(4);

  const countMatch = countPart.match(/^(\d+)(\d+)$/);
  if (!countMatch) {
    const mid = Math.floor(countPart.length / 2);
    return {
      protocol,
      tlsVersion,
      sni,
      cipherCount: parseInt(countPart.slice(0, mid), 10) || 0,
      extensionCount: parseInt(countPart.slice(mid), 10) || 0,
      cipherHash: parts[1]!,
      extensionHash: parts[2]!,
    };
  }

  return {
    protocol,
    tlsVersion,
    sni,
    cipherCount: parseInt(countMatch[1]!, 10),
    extensionCount: parseInt(countMatch[2]!, 10),
    cipherHash: parts[1]!,
    extensionHash: parts[2]!,
  };
}

function matchBrowserProfile(parsed: JA4Parsed): BrowserProfile | null {
  const prefix = `${parsed.protocol}${parsed.tlsVersion}${parsed.sni}`;
  for (const profile of BROWSER_PROFILES) {
    const prefixMatch = profile.ja4Prefixes.some(p => prefix.startsWith(p));
    if (prefixMatch && profile.cipherHashes.has(parsed.cipherHash)) {
      return profile;
    }
  }
  return null;
}

function computeAnomalyScore(parsed: JA4Parsed): number {
  let score = 0;

  if (parsed.tlsVersion < '12') score += 0.4;
  if (parsed.cipherCount < 5) score += 0.2;
  if (parsed.cipherCount > 50) score += 0.15;
  if (parsed.extensionCount < 3) score += 0.25;
  if (parsed.sni === '0') score += 0.15;

  return Math.min(1, score);
}

function computeRawDistance(fp: string): number {
  let suspicious = 0;
  if (fp.length < 10) suspicious += 0.3;
  if (!/[a-f0-9]/i.test(fp)) suspicious += 0.4;
  if (fp.length > 200) suspicious += 0.2;
  return Math.min(1, suspicious);
}

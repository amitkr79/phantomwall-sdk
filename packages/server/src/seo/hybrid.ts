import type { ContentMode } from '@phantomwall/core';
import { verifySearchBot } from '../fingerprint/dns-verify';

export interface RouteModeRule {
  match: string;
  mode: ContentMode;
}

export interface SearchBotBypassEvent {
  timestamp: number;
  bot: string;
  ip: string;
  url: string;
  method: 'dns' | 'asn';
}

export interface RobotsTxtOptions {
  allowSearchBots?: string[];
  disallowAICrawlers?: string[];
  sitemapUrl?: string;
  disallowPaths?: string[];
}

const DEFAULT_SEARCH_BOTS = ['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'YandexBot', 'Baiduspider'];

const DEFAULT_AI_CRAWLERS = [
  'GPTBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-Web',
  'anthropic-ai',
  'CCBot',
  'Google-Extended',
  'PerplexityBot',
  'Bytespider',
  'Applebot-Extended',
  'Meta-ExternalAgent',
  'FacebookBot',
  'cohere-ai',
  'Diffbot',
  'Amazonbot',
  'YouBot',
];

/**
 * Representative IPv4 /24 & /16 prefixes for major search engine crawlers.
 * Used as a secondary verification layer alongside reverse+forward DNS.
 */
const SEARCH_BOT_IP_PREFIXES: Record<string, string[]> = {
  googlebot: ['66.249.', '64.233.', '72.14.', '209.85.', '216.239.'],
  bingbot: ['40.77.167.', '157.55.39.', '207.46.13.', '52.167.144.'],
  duckduckbot: ['20.191.45.', '40.88.21.', '52.142.26.'],
  applebot: ['17.'],
  yandexbot: ['5.255.253.', '77.88.47.', '87.250.224.', '95.108.213.'],
  baiduspider: ['180.76.', '220.181.108.', '116.179.32.'],
};

const SEARCH_BOT_UA_MAP: Array<[RegExp, string]> = [
  [/googlebot/i, 'googlebot'],
  [/bingbot/i, 'bingbot'],
  [/duckduckbot/i, 'duckduckbot'],
  [/applebot(?!-extended)/i, 'applebot'],
  [/yandexbot/i, 'yandexbot'],
  [/baiduspider/i, 'baiduspider'],
];

/**
 * Detects whether a User-Agent claims to be a supported search engine bot.
 * Returns the canonical bot id or null.
 */
export function detectSearchBotClaim(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  for (const [pattern, name] of SEARCH_BOT_UA_MAP) {
    if (pattern.test(userAgent)) return name;
  }
  return null;
}

/**
 * Secondary IP prefix check corresponding to known search engine crawler ASNs.
 */
export function verifySearchBotASN(ip: string, claimedBot: string): boolean {
  const prefixes = SEARCH_BOT_IP_PREFIXES[claimedBot.toLowerCase()];
  if (!prefixes) return false;
  return prefixes.some(prefix => ip.startsWith(prefix));
}

/**
 * Verifies a claimed search bot via reverse+forward DNS (preferred) and optional ASN check.
 */
export async function verifySearchBotIdentity(
  ip: string,
  claimedBot: string,
  options: { verifyViaDNS?: boolean; verifyViaASN?: boolean } = {},
): Promise<{ verified: boolean; method: 'dns' | 'asn' | null }> {
  const useDNS = options.verifyViaDNS ?? true;
  const useASN = options.verifyViaASN ?? true;

  if (useDNS) {
    const dnsOk = await verifySearchBot(ip, claimedBot);
    if (dnsOk) return { verified: true, method: 'dns' };
  }

  if (useASN && verifySearchBotASN(ip, claimedBot)) {
    return { verified: true, method: 'asn' };
  }

  return { verified: false, method: null };
}

/**
 * Matches a request path against configured per-route content modes.
 * Supports exact matches, prefix wildcards (`/blog/*`), and global `*`.
 */
export function matchRouteMode(
  url: string,
  rules: RouteModeRule[] | undefined,
  fallbackMode: ContentMode,
): ContentMode {
  if (!rules || rules.length === 0) return fallbackMode;
  const pathname = url.split('?')[0] ?? url;

  for (const rule of rules) {
    if (rule.match === '*') return rule.mode;
    if (rule.match.endsWith('/*')) {
      const prefix = rule.match.slice(0, -1);
      if (pathname === rule.match.slice(0, -2) || pathname.startsWith(prefix)) {
        return rule.mode;
      }
    } else if (rule.match.endsWith('*')) {
      if (pathname.startsWith(rule.match.slice(0, -1))) return rule.mode;
    } else if (pathname === rule.match) {
      return rule.mode;
    }
  }

  return fallbackMode;
}

/**
 * Generates a robots.txt allowing verified search engines and disallowing AI crawlers.
 */
export function generateRobotsTxt(options: RobotsTxtOptions = {}): string {
  const searchBots = options.allowSearchBots ?? DEFAULT_SEARCH_BOTS;
  const aiCrawlers = options.disallowAICrawlers ?? DEFAULT_AI_CRAWLERS;
  const disallowPaths = options.disallowPaths ?? ['/__phantomwall/'];
  const lines: string[] = [];

  for (const bot of searchBots) {
    lines.push(`User-agent: ${bot}`);
    lines.push('Allow: /');
    for (const p of disallowPaths) lines.push(`Disallow: ${p}`);
    lines.push('');
  }

  for (const crawler of aiCrawlers) {
    lines.push(`User-agent: ${crawler}`);
    lines.push('Disallow: /');
    lines.push('');
  }

  lines.push('User-agent: *');
  lines.push('Allow: /');
  for (const p of disallowPaths) lines.push(`Disallow: ${p}`);

  if (options.sitemapUrl) {
    lines.push('');
    lines.push(`Sitemap: ${options.sitemapUrl}`);
  }

  return lines.join('\n') + '\n';
}

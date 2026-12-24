import { describe, it, expect } from 'vitest';
import {
  detectSearchBotClaim,
  verifySearchBotASN,
  matchRouteMode,
  generateRobotsTxt,
} from './hybrid';

describe('Hybrid SEO helpers', () => {
  it('detects supported search engine claims and ignores AI crawlers', () => {
    expect(detectSearchBotClaim('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe('googlebot');
    expect(detectSearchBotClaim('Mozilla/5.0 (compatible; bingbot/2.0)')).toBe('bingbot');
    expect(detectSearchBotClaim('Mozilla/5.0 (compatible; Applebot/0.1)')).toBe('applebot');
    expect(detectSearchBotClaim('Mozilla/5.0 (compatible; DuckDuckBot/1.0)')).toBe('duckduckbot');
    expect(detectSearchBotClaim('Applebot-Extended/0.1')).toBeNull();
    expect(detectSearchBotClaim('GPTBot/1.0')).toBeNull();
    expect(detectSearchBotClaim(undefined)).toBeNull();
  });

  it('verifies search bot IPs against known ASN prefixes', () => {
    expect(verifySearchBotASN('66.249.66.1', 'googlebot')).toBe(true);
    expect(verifySearchBotASN('203.0.113.50', 'googlebot')).toBe(false);
    expect(verifySearchBotASN('40.77.167.12', 'bingbot')).toBe(true);
    expect(verifySearchBotASN('17.58.99.1', 'applebot')).toBe(true);
  });

  it('matches per-route content modes accurately', () => {
    const rules = [
      { match: '/blog/*', mode: 'hybrid' as const },
      { match: '/dashboard/*', mode: 'canvas' as const },
      { match: '/vault', mode: 'fragmented' as const },
    ];

    expect(matchRouteMode('/blog/post-1?ref=x', rules, 'normal')).toBe('hybrid');
    expect(matchRouteMode('/blog', rules, 'normal')).toBe('hybrid');
    expect(matchRouteMode('/dashboard/settings', rules, 'normal')).toBe('canvas');
    expect(matchRouteMode('/vault', rules, 'normal')).toBe('fragmented');
    expect(matchRouteMode('/pricing', rules, 'normal')).toBe('normal');
  });

  it('generates robots.txt allowing search bots and blocking AI crawlers', () => {
    const txt = generateRobotsTxt({ sitemapUrl: 'https://example.com/sitemap.xml' });
    expect(txt).toContain('User-agent: Googlebot\nAllow: /');
    expect(txt).toContain('User-agent: GPTBot\nDisallow: /');
    expect(txt).toContain('User-agent: ClaudeBot\nDisallow: /');
    expect(txt).toContain('Sitemap: https://example.com/sitemap.xml');
  });
});

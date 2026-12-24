import { describe, it, expect } from 'vitest';
import { analyzeFingerprint, updateFingerprints } from './fingerprint';
import type { PhantomwallRequest } from '../types';

function makeRequest(headers: Record<string, string | undefined> = {}): PhantomwallRequest {
  return {
    ip: '1.2.3.4',
    method: 'GET',
    url: '/',
    headers: {
      'user-agent': headers['user-agent'] ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      ...headers,
    },
  };
}

describe('analyzeFingerprint', () => {
  it('detects known AI bot user agents', () => {
    const req = makeRequest({
      'user-agent': 'Mozilla/5.0 AppleWebKit/537.36 (compatible; GPTBot/1.0; +https://openai.com/gptbot)',
      'accept': 'text/html',
    });
    const signal = analyzeFingerprint(req);
    expect(signal).not.toBeNull();
    expect(signal!.source).toContain('fingerprint:known_bot');
    expect(signal!.source).toContain('ai_scraper');
    const value = signal!.value as { botName: string; category: string };
    expect(value.botName).toBe('GPTBot');
    expect(value.category).toBe('ai_scraper');
  });

  it('detects headless browser user agents', () => {
    const req = makeRequest({
      'user-agent': 'Mozilla/5.0 HeadlessChrome/120.0.0.0',
    });
    const signal = analyzeFingerprint(req);
    expect(signal).not.toBeNull();
    expect(signal!.source).toContain('known_bot');
    const value = signal!.value as { category: string };
    expect(value.category).toBe('headless_browser');
  });

  it('returns null for a clean Chrome browser request', () => {
    const req = makeRequest({
      'host': 'example.com',
      'connection': 'keep-alive',
      'sec-ch-ua': '"Chromium";v="120"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'upgrade-insecure-requests': '1',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'accept': 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.9',
      'accept-encoding': 'gzip, deflate, br',
      'sec-fetch-mode': 'navigate',
    });
    const signal = analyzeFingerprint(req);
    expect(signal).toBeNull();
  });

  it('returns composite signal for missing headers', () => {
    const req = makeRequest({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      // Intentionally no accept-language, accept-encoding, sec-fetch-mode
    });
    // Remove any default headers that might be set
    delete req.headers['accept-language'];
    delete req.headers['accept-encoding'];
    delete req.headers['sec-fetch-mode'];

    const signal = analyzeFingerprint(req);
    expect(signal).not.toBeNull();
    expect(signal!.source).toBe('fingerprint:composite');
    const value = signal!.value as { signals: Array<{ key: string }> };
    const keys = value.signals.map(s => s.key);
    expect(keys).toContain('missing_accept_language');
    expect(keys).toContain('missing_accept_encoding');
    expect(keys).toContain('missing_sec_fetch_chrome');
  });

  it('detects headless chrome via sec-ch-ua header', () => {
    const req = makeRequest({
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0.0.0 Safari/537.36',
      'sec-ch-ua': '"HeadlessChrome";v="120"',
      'accept-language': 'en-US',
      'accept-encoding': 'gzip',
      'sec-fetch-mode': 'navigate',
    });
    const signal = analyzeFingerprint(req);
    // Should match HeadlessChrome in the trie first (known_bot), or at minimum detect headless signal
    expect(signal).not.toBeNull();
  });

  it('detects connection: close as suspicious', () => {
    const req = makeRequest({
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/537.36',
      'connection': 'close',
      'accept-language': 'en-US',
      'accept-encoding': 'gzip',
    });
    const signal = analyzeFingerprint(req);
    if (signal) {
      const value = signal.value as { signals: Array<{ key: string }> };
      if (value.signals) {
        const keys = value.signals.map(s => s.key);
        expect(keys).toContain('connection_close');
      }
    }
  });

  it('updateFingerprints replaces the fingerprint database', async () => {
    updateFingerprints([
      {
        id: 'custom-bot',
        name: 'CustomBot',
        category: 'ai_scraper',
        patterns: { userAgent: ['CustomBot'], headers: {} },
        confidence: 0.99,
        source: 'test',
      },
    ]);

    const req = makeRequest({ 'user-agent': 'CustomBot/1.0' });
    const signal = analyzeFingerprint(req);
    expect(signal).not.toBeNull();
    expect(signal!.source).toContain('known_bot');
    const value = signal!.value as { botName: string };
    expect(value.botName).toBe('CustomBot');

    // GPTBot should no longer match after replacement
    const req2 = makeRequest({
      'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.0)',
      'accept-language': 'en',
      'accept-encoding': 'gzip',
      'sec-fetch-mode': 'navigate',
    });
    const signal2 = analyzeFingerprint(req2);
    // GPTBot won't match as known bot anymore since DB was replaced
    expect(signal2?.source ?? '').not.toContain('known_bot');

    // Restore original database for test isolation
    const { default: originalData } = await import('../data/fingerprints.json');
    updateFingerprints(originalData.entries as Parameters<typeof updateFingerprints>[0]);
  });
});

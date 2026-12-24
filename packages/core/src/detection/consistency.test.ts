import { describe, it, expect } from 'vitest';
import { computeJA4H, analyzeProtocolConsistency } from './consistency';
import type { PhantomwallRequest } from '../types';

function makeReq(overrides: Partial<PhantomwallRequest> = {}): PhantomwallRequest {
  return {
    ip: '198.51.100.1',
    method: 'GET',
    url: '/pricing',
    headers: {},
    ...overrides,
  };
}

describe('Protocol Consistency & JA4H', () => {
  it('computes deterministic JA4H fingerprints', () => {
    const req = makeReq({
      headers: {
        'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
        'accept-language': 'en-US,en;q=0.9',
        cookie: 'sid=abc',
      },
    });
    const fp1 = computeJA4H(req);
    const fp2 = computeJA4H(req);
    expect(fp1).toBe(fp2);
    expect(fp1).toMatch(/^ge11cn02enus_[a-f0-9]{12}$/);
  });

  it('returns null for consistent Chrome and Firefox requests', () => {
    const chrome = analyzeProtocolConsistency(
      makeReq({
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
          'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126"',
          'sec-ch-ua-platform': '"Windows"',
          'sec-ch-ua-mobile': '?0',
          'sec-fetch-mode': 'navigate',
        },
        tlsFingerprint: 't13d1516h2_8daaf6152771_e5627efa2ab1',
      }),
    );
    expect(chrome).toBeNull();

    const firefox = analyzeProtocolConsistency(
      makeReq({
        headers: {
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
        },
      }),
    );
    expect(firefox).toBeNull();
  });

  it('detects Firefox + Sec-CH-UA brand mismatch and UA/Platform mismatch', () => {
    const sig = analyzeProtocolConsistency(
      makeReq({
        headers: {
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
          'sec-ch-ua': '"Google Chrome";v="126"',
          'sec-ch-ua-platform': '"Windows"',
        },
      }),
    );
    expect(sig).not.toBeNull();
    expect(sig!.source).toBe('consistency:protocol_mismatch');
    const mismatches = (sig!.value as { mismatches: string[] }).mismatches;
    expect(mismatches).toContain('ua_client_hints_brand_mismatch');
    expect(mismatches).toContain('ua_platform_mismatch');
  });

  it('detects TLS 1.0 + modern Chrome and HTTP/2 pseudo-header mismatch', () => {
    const sig = analyzeProtocolConsistency(
      makeReq({
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
          'sec-ch-ua': '"Google Chrome";v="126"',
        },
        tlsFingerprint: 't10i040200_111122223333_444455556666',
        h2Fingerprint: '1:65536|32768|0|m,p,a,s',
      }),
    );
    expect(sig).not.toBeNull();
    const mismatches = (sig!.value as { mismatches: string[] }).mismatches;
    expect(mismatches).toContain('tls_ua_version_mismatch');
    expect(mismatches).toContain('tls_missing_sni_for_browser');
    expect(mismatches).toContain('tls_missing_alpn_for_browser');
    expect(mismatches).toContain('h2_profile_mismatch');
  });
});

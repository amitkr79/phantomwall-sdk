import { createHash } from 'crypto';
import type { PhantomwallRequest, ThreatSignal } from '../types';

function headerStr(request: PhantomwallRequest, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(request.headers)) {
    if (k.toLowerCase() !== target || v === undefined) continue;
    return Array.isArray(v) ? v.join(', ') : v;
  }
  return '';
}

function sha256Trunc12(input: string): string {
  if (!input) return '000000000000';
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

/**
 * Computes a deterministic JA4H-style HTTP request fingerprint:
 * <method2><ver2><cookie><referer><headerCount2><lang4>_<headerHash12>
 */
export function computeJA4H(request: PhantomwallRequest): string {
  const method2 = (request.method || 'GE').slice(0, 2).toLowerCase().padEnd(2, 'x');
  const ver2 = request.h2Fingerprint || request.headers[':method'] ? '20' : '11';
  const cookieFlag = headerStr(request, 'cookie') ? 'c' : 'n';
  const refererFlag = headerStr(request, 'referer') ? 'r' : 'n';

  const headerNames = Object.keys(request.headers)
    .map(k => k.toLowerCase())
    .filter(k => k !== 'cookie' && k !== 'referer' && !k.startsWith(':'));

  const headerCount2 = String(Math.min(99, headerNames.length)).padStart(2, '0');
  const rawLang = headerStr(request, 'accept-language')
    .split(',')[0]
    ?.replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
    .slice(0, 4) ?? '';
  const lang4 = (rawLang || '0000').padEnd(4, '0');

  const headerHash12 = sha256Trunc12([...headerNames].sort().join(','));
  return `${method2}${ver2}${cookieFlag}${refererFlag}${headerCount2}${lang4}_${headerHash12}`;
}

/**
 * Cross-checks explicit contradictions across TLS JA4, HTTP/2 fingerprint,
 * User-Agent, and Client Hints (Sec-CH-UA*).
 *
 * Intentionally avoids flagging requests that simply omit optional headers
 * (prevents false positives on older clients, minimal proxies, and unit fixtures).
 */
export function analyzeProtocolConsistency(request: PhantomwallRequest): ThreatSignal | null {
  const mismatches: string[] = [];
  let score = 0;

  const ua = headerStr(request, 'user-agent');
  const uaLower = ua.toLowerCase();
  const secChUa = headerStr(request, 'sec-ch-ua');
  const secChPlatform = headerStr(request, 'sec-ch-ua-platform').replace(/"/g, '').trim().toLowerCase();
  const secChMobile = headerStr(request, 'sec-ch-ua-mobile').trim();
  const secFetchMode = headerStr(request, 'sec-fetch-mode').toLowerCase();

  const claimsChrome = /chrome\/(\d+)/i.test(ua) && !/edg\/|opr\//i.test(ua);
  const chromeMajor = (() => {
    const m = ua.match(/chrome\/(\d+)/i);
    return m ? Number(m[1]) : 0;
  })();
  const claimsEdge = /edg\/(\d+)/i.test(ua);
  const claimsFirefox = /firefox\//i.test(ua);
  const claimsSafari = /safari\//i.test(ua) && !/chrome\/|chromium\/|crios\//i.test(ua);
  const claimsChromiumClient = (claimsChrome && chromeMajor >= 100) || claimsEdge;

  // 1. Sec-CH-UA brand vs User-Agent
  if ((claimsFirefox || claimsSafari) && secChUa) {
    score += 0.65;
    mismatches.push('ua_client_hints_brand_mismatch');
  } else if (claimsChromiumClient && secFetchMode === 'navigate' && !secChUa) {
    score += 0.45;
    mismatches.push('chromium_navigate_missing_sec_ch_ua');
  }

  // 2. Sec-CH-UA-Platform vs User-Agent OS
  if (secChPlatform && uaLower) {
    if (secChPlatform === 'windows' && !uaLower.includes('windows')) {
      score += 0.55;
      mismatches.push('ua_platform_mismatch');
    } else if (secChPlatform === 'macos' && !(uaLower.includes('mac os') || uaLower.includes('macintosh'))) {
      score += 0.55;
      mismatches.push('ua_platform_mismatch');
    } else if (secChPlatform === 'android' && !uaLower.includes('android')) {
      score += 0.55;
      mismatches.push('ua_platform_mismatch');
    } else if (secChPlatform === 'linux' && (uaLower.includes('windows') || uaLower.includes('macintosh'))) {
      score += 0.55;
      mismatches.push('ua_platform_mismatch');
    }
  }

  // 3. Sec-CH-UA-Mobile vs UA Mobile token
  if (secChMobile === '?1' && uaLower && !uaLower.includes('mobile') && !uaLower.includes('android')) {
    score += 0.45;
    mismatches.push('ua_mobile_mismatch');
  } else if (secChMobile === '?0' && uaLower.includes('mobile')) {
    score += 0.40;
    mismatches.push('ua_mobile_mismatch');
  }

  // 4. TLS JA4 vs claimed modern browser
  const ja4 =
    request.tlsFingerprint ||
    (request.trustTlsHeaders === true ? headerStr(request, 'x-ja4-hash') : '');

  if (ja4 && /^t(\d{2})([di])(\d{2})(\d{2})([a-z0-9]{2})_/i.test(ja4)) {
    const m = ja4.match(/^t(\d{2})([di])(\d{2})(\d{2})([a-z0-9]{2})_/i)!;
    const tlsVer = m[1]!;
    const sniFlag = m[2]!.toLowerCase();
    const alpn = m[5]!.toLowerCase();
    const modernBrowser = claimsChromiumClient || claimsFirefox || claimsSafari;

    if (modernBrowser && (tlsVer === '10' || tlsVer === '11')) {
      score += 0.65;
      mismatches.push('tls_ua_version_mismatch');
    }
    if (modernBrowser && sniFlag === 'i') {
      score += 0.35;
      mismatches.push('tls_missing_sni_for_browser');
    }
    if (modernBrowser && alpn === '00') {
      score += 0.30;
      mismatches.push('tls_missing_alpn_for_browser');
    }
  }

  // 5. HTTP/2 fingerprint vs claimed Chrome
  const h2 =
    request.h2Fingerprint ||
    (request.trustTlsHeaders === true ? headerStr(request, 'x-h2-fingerprint') : '');

  if (h2 && claimsChromiumClient) {
    // Expected Chromium pseudo-header order starts with m,a,s,p (not :method,:path,:authority,:scheme)
    const parts = h2.split('|');
    const pseudoOrder = parts[3]?.toLowerCase() ?? '';
    const windowUpdate = Number(parts[1] ?? '');
    if (pseudoOrder && pseudoOrder !== 'm,a,s,p' && /^[masp,]+$/.test(pseudoOrder)) {
      score += 0.55;
      mismatches.push('h2_profile_mismatch');
    } else if (Number.isFinite(windowUpdate) && windowUpdate > 0 && windowUpdate < 65536) {
      score += 0.45;
      mismatches.push('h2_profile_mismatch');
    }
  }

  if (mismatches.length === 0) return null;

  const clampedScore = Math.min(1, Number(score.toFixed(3)));
  return {
    source: 'consistency:protocol_mismatch',
    weight: 0.85,
    confidence: Math.min(0.95, 0.55 + mismatches.length * 0.15),
    value: {
      patternScore: clampedScore,
      mismatches: Array.from(new Set(mismatches)),
      ja4h: computeJA4H(request),
    },
    timestamp: Date.now(),
  };
}

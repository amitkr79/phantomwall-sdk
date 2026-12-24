import { promises as dns } from 'dns';

interface CacheEntry {
  verified: boolean;
  expiresAt: number;
}

const VERIFIED_DOMAINS: Record<string, string[]> = {
  googlebot: ['.googlebot.com', '.google.com'],
  bingbot: ['.search.msn.com'],
  yandexbot: ['.yandex.ru', '.yandex.net', '.yandex.com'],
  baiduspider: ['.baidu.com', '.baidu.jp'],
  duckduckbot: ['.duckduckgo.com'],
  applebot: ['.applebot.apple.com'],
};

const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_SIZE = 10_000;
const DNS_TIMEOUT_MS = 2_000;

function withDnsTimeout<T>(promise: Promise<T>, ms = DNS_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('DNS lookup timed out')), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export async function verifySearchBot(
  ip: string,
  claimedBot: string,
): Promise<boolean> {
  const cacheKey = `${ip}:${claimedBot}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    // Promote to most-recently-used by re-inserting at end
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
    return cached.verified;
  }

  const allowedDomains = VERIFIED_DOMAINS[claimedBot.toLowerCase()];
  if (!allowedDomains) {
    cacheResult(cacheKey, false);
    return false;
  }

  try {
    // Step 1: Reverse DNS — IP → hostname
    const hostnames = await withDnsTimeout(dns.reverse(ip));
    if (hostnames.length === 0) {
      cacheResult(cacheKey, false);
      return false;
    }

    const hostname = hostnames[0]!.toLowerCase().replace(/\.$/, '');

    // Step 2: Check hostname ends with an allowed domain
    const domainMatch = allowedDomains.some(domain =>
      hostname.endsWith(domain),
    );
    if (!domainMatch) {
      cacheResult(cacheKey, false);
      return false;
    }

    // Step 3: Forward DNS — hostname → IP (IPv4 or IPv6), confirm it matches
    const isIpv6 = ip.includes(':');
    const addresses = await withDnsTimeout(
      isIpv6 ? dns.resolve6(hostname) : dns.resolve4(hostname),
    );
    const normalizedIp = ip.toLowerCase();
    const verified = addresses.some(addr => addr.toLowerCase() === normalizedIp);

    cacheResult(cacheKey, verified);
    return verified;
  } catch {
    cacheResult(cacheKey, false);
    return false;
  }
}

function cacheResult(key: string, verified: boolean): void {
  if (cache.size >= MAX_CACHE_SIZE) {
    // Evict oldest entries
    const toDelete = Math.floor(MAX_CACHE_SIZE * 0.2);
    let deleted = 0;
    for (const k of cache.keys()) {
      if (deleted >= toDelete) break;
      cache.delete(k);
      deleted++;
    }
  }

  cache.set(key, {
    verified,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export function clearVerificationCache(): void {
  cache.clear();
}

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

export type ChallengeLevel = 'passive' | 'light' | 'active';

export interface SignedPoiChallenge {
  id: string;
  sessionId: string;
  difficulty: number;
  nonce: string;
  requiredProofTypes: string[];
  level: ChallengeLevel;
  issuedAt: number;
  expiresAt: number;
  signature: string;
}

const DEFAULT_CHALLENGE_TTL_MS = 2 * 60 * 1000;
const DEFAULT_PROOF_COOKIE_TTL_SEC = 15 * 60;
export const PROOF_TOKEN_COOKIE = '__phantomwall_poi';

function hmacHex(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && bufA.length > 0 && timingSafeEqual(bufA, bufB);
}

function challengePayload(ch: Omit<SignedPoiChallenge, 'signature'>): string {
  return `${ch.id}:${ch.sessionId}:${ch.difficulty}:${ch.nonce}:${ch.level}:${ch.issuedAt}:${ch.expiresAt}:${ch.requiredProofTypes.join(',')}`;
}

/**
 * Creates an HMAC-SHA256 signed PoI challenge so clients cannot forge or extend expiry.
 */
export function createSignedChallenge(
  secret: string,
  sessionId: string,
  options: {
    difficulty?: number;
    level?: ChallengeLevel;
    requiredProofTypes?: string[];
    ttlMs?: number;
  } = {},
): SignedPoiChallenge {
  const now = Date.now();
  const base: Omit<SignedPoiChallenge, 'signature'> = {
    id: randomBytes(8).toString('hex'),
    sessionId,
    difficulty: options.difficulty ?? 2,
    nonce: randomBytes(16).toString('hex'),
    requiredProofTypes: options.requiredProofTypes ?? ['mouse', 'scroll'],
    level: options.level ?? 'passive',
    issuedAt: now,
    expiresAt: now + (options.ttlMs ?? DEFAULT_CHALLENGE_TTL_MS),
  };
  return { ...base, signature: hmacHex(secret, challengePayload(base)) };
}

/**
 * Verifies HMAC signature, session binding, and expiry in constant time.
 */
export function verifySignedChallenge(
  secret: string,
  challenge: SignedPoiChallenge,
  expectedSessionId: string,
): { valid: boolean; reason?: 'expired' | 'session_mismatch' | 'invalid_signature' } {
  if (Date.now() > challenge.expiresAt) return { valid: false, reason: 'expired' };
  if (challenge.sessionId !== expectedSessionId) return { valid: false, reason: 'session_mismatch' };
  const expected = hmacHex(secret, challengePayload(challenge));
  if (!safeEqualHex(expected, challenge.signature)) return { valid: false, reason: 'invalid_signature' };
  return { valid: true };
}

/**
 * Bounded, TTL-pruned single-use nonce store preventing PoI challenge replay attacks.
 */
export class ChallengeNonceStore {
  private readonly consumed = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = 50_000) {
    this.maxEntries = maxEntries;
  }

  /**
   * Marks a challenge ID as consumed until `expiresAt`.
   * Returns `true` if newly consumed, or `false` if already used (replay).
   */
  consume(challengeId: string, expiresAt: number): boolean {
    const now = Date.now();
    this.prune(now);

    const existing = this.consumed.get(challengeId);
    if (existing !== undefined && existing > now) {
      return false;
    }

    if (this.consumed.size >= this.maxEntries) {
      const oldest = this.consumed.keys().next().value;
      if (oldest !== undefined) this.consumed.delete(oldest);
    }

    this.consumed.set(challengeId, expiresAt);
    return true;
  }

  get size(): number {
    return this.consumed.size;
  }

  clear(): void {
    this.consumed.clear();
  }

  private prune(now: number): void {
    for (const [id, exp] of this.consumed) {
      if (exp <= now) {
        this.consumed.delete(id);
      } else {
        // Insertion order roughly tracks expiry; stop after checking a small batch when bounded
        break;
      }
    }
  }
}

/**
 * Verifies a SHA-256 Proof-of-Work counter against the challenge nonce and leading-zero difficulty.
 */
export function verifyPoW(nonce: string, counter: number, difficulty: number): boolean {
  if (!Number.isInteger(counter) || counter < 0 || !Number.isInteger(difficulty) || difficulty < 0) {
    return false;
  }
  const prefix = '0'.repeat(difficulty);
  const digest = createHash('sha256').update(`${nonce}:${counter}`).digest('hex');
  return digest.startsWith(prefix);
}

/**
 * Verifies HMAC signature, session binding, expiry, and single-use replay protection atomically.
 */
export function verifyAndConsumeChallenge(
  secret: string,
  challenge: SignedPoiChallenge,
  expectedSessionId: string,
  nonceStore: ChallengeNonceStore,
): { valid: boolean; reason?: 'expired' | 'session_mismatch' | 'invalid_signature' | 'replayed' } {
  const check = verifySignedChallenge(secret, challenge, expectedSessionId);
  if (!check.valid) return check;
  if (!nonceStore.consume(challenge.id, challenge.expiresAt)) {
    return { valid: false, reason: 'replayed' };
  }
  return { valid: true };
}

/**
 * Issues a signed proof cache token (default 15 minutes) stored in an HttpOnly cookie.
 */
export function issueProofToken(secret: string, sessionId: string, ttlSeconds = DEFAULT_PROOF_COOKIE_TTL_SEC): string {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const body = `${sessionId}.${expiresAt}`;
  const sig = hmacHex(secret, `poi-token:${body}`);
  return `${body}.${sig}`;
}

/**
 * Verifies a cached PoI proof token in constant time.
 */
export function verifyProofToken(secret: string, token: string, expectedSessionId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [sessionId, expRaw, sig] = parts as [string, string, string];
  if (sessionId !== expectedSessionId) return false;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const expected = hmacHex(secret, `poi-token:${sessionId}.${expRaw}`);
  return safeEqualHex(expected, sig);
}

/**
 * Formats a secure HttpOnly SameSite=Strict Set-Cookie value for the cached proof token.
 */
export function formatProofCookie(token: string, ttlSeconds = DEFAULT_PROOF_COOKIE_TTL_SEC, secure = true): string {
  const secureFlag = secure ? '; Secure' : '';
  return `${PROOF_TOKEN_COOKIE}=${token}; Path=/; HttpOnly${secureFlag}; SameSite=Strict; Max-Age=${ttlSeconds}`;
}

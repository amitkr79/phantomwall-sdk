import { describe, it, expect } from 'vitest';
import {
  ChallengeNonceStore,
  createSignedChallenge,
  verifySignedChallenge,
  verifyAndConsumeChallenge,
  verifyPoW,
  issueProofToken,
  verifyProofToken,
  formatProofCookie,
} from './challenge';
import { createHash } from 'crypto';

describe('Server-signed PoI challenges & proof cookie caching', () => {
  const secret = 'test-hmac-secret-key';

  it('signs and verifies challenges bound to session and expiry', () => {
    const ch = createSignedChallenge(secret, 'sess-1', { level: 'active', ttlMs: 10_000 });
    expect(verifySignedChallenge(secret, ch, 'sess-1')).toEqual({ valid: true });
    expect(verifySignedChallenge(secret, ch, 'sess-2')).toEqual({ valid: false, reason: 'session_mismatch' });
    expect(verifySignedChallenge(secret, { ...ch, difficulty: 99 }, 'sess-1')).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
    expect(verifySignedChallenge(secret, { ...ch, expiresAt: Date.now() - 1 }, 'sess-1')).toEqual({
      valid: false,
      reason: 'expired',
    });
  });

  it('issues, validates, and formats HttpOnly proof cache cookies', () => {
    const token = issueProofToken(secret, 'sess-abc', 900);
    expect(verifyProofToken(secret, token, 'sess-abc')).toBe(true);
    expect(verifyProofToken(secret, token, 'sess-other')).toBe(false);
    expect(verifyProofToken(secret, `${token}x`, 'sess-abc')).toBe(false);

    const cookie = formatProofCookie(token, 900, true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Max-Age=900');
  });

  it('rejects replayed challenges via ChallengeNonceStore', () => {
    const store = new ChallengeNonceStore();
    const ch = createSignedChallenge(secret, 'sess-r1', { ttlMs: 10_000 });
    expect(verifyAndConsumeChallenge(secret, ch, 'sess-r1', store)).toEqual({ valid: true });
    expect(verifyAndConsumeChallenge(secret, ch, 'sess-r1', store)).toEqual({
      valid: false,
      reason: 'replayed',
    });
  });

  it('verifies SHA-256 Proof-of-Work counters', () => {
    const nonce = 'test-nonce';
    const difficulty = 2;
    let counter = 0;
    while (!createHash('sha256').update(`${nonce}:${counter}`).digest('hex').startsWith('00')) {
      counter++;
    }
    expect(verifyPoW(nonce, counter, difficulty)).toBe(true);
    expect(verifyPoW(nonce, -1, difficulty)).toBe(false);
    expect(verifyPoW(nonce, 1.5, difficulty)).toBe(false);
  });
});

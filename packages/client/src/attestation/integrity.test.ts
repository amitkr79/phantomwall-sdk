import { describe, it, expect, beforeAll } from 'vitest';
import { webcrypto } from 'node:crypto';
import { collectIntegritySignals, AttestationSigner } from './integrity';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
});

describe('Client Attestation & Prototype Integrity', () => {
  it('flags tampered non-native prototype overrides', () => {
    const clean = collectIntegritySignals({
      Function: { prototype: { toString: Function.prototype.toString } },
    });
    expect(clean.tamperedApis).toEqual([]);
    expect(clean.nonNativeCount).toBe(0);

    const fakeNow = () => 12345;
    const tampered = collectIntegritySignals({
      Performance: { prototype: { now: fakeNow } },
      EventTarget: { prototype: { addEventListener: () => {} } },
    });
    expect(tampered.tamperedApis).toContain('Performance.prototype.now');
    expect(tampered.tamperedApis).toContain('EventTarget.prototype.addEventListener');
    expect(tampered.nonNativeCount).toBe(2);
  });

  it('signs and verifies telemetry payloads with a non-extractable ECDSA P-256 keypair', async () => {
    const signer = new AttestationSigner();
    const pub = await signer.init();
    expect(pub.kty).toBe('EC');

    const payload = { clicks: 3, scrollY: 420 };
    const attested = await signer.signPayload(payload, 'nonce-abc-123');
    expect(attested.signature.length).toBeGreaterThan(20);

    const ok = await AttestationSigner.verifySignature(
      attested.publicKey,
      payload,
      'nonce-abc-123',
      attested.signature,
    );
    expect(ok).toBe(true);

    const tamperedPayload = await AttestationSigner.verifySignature(
      attested.publicKey,
      { clicks: 99, scrollY: 420 },
      'nonce-abc-123',
      attested.signature,
    );
    expect(tamperedPayload).toBe(false);

    const wrongNonce = await AttestationSigner.verifySignature(
      attested.publicKey,
      payload,
      'different-nonce',
      attested.signature,
    );
    expect(wrongNonce).toBe(false);
  });
});

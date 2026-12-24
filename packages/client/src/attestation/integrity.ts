/**
 * @phantomwall/client — Cryptographic Client Attestation & Prototype Integrity
 *
 * 1. collectIntegritySignals(): detects JS API monkey-patching / stealth Proxy wrappers
 *    by inspecting Function.prototype.toString.call(fn) for `[native code]` and eval length.
 * 2. AttestationSigner: generates a non-extractable ECDSA P-256 keypair via WebCrypto
 *    and signs telemetry payloads bound to a server-issued nonce.
 */

export interface IntegrityReport {
  tamperedApis: string[];
  nonNativeCount: number;
  evalLengthOk: boolean;
  collectedAt: number;
}

const NATIVE_CODE_RE = /\{\s*\[native code\]\s*\}/;

function isLikelyNative(fn: unknown): boolean {
  if (typeof fn !== 'function') return true;
  try {
    return NATIVE_CODE_RE.test(Function.prototype.toString.call(fn));
  } catch {
    return false;
  }
}

/**
 * Inspects core browser APIs for non-native hooks/wrappers injected by stealth frameworks.
 * Completely safe in Node.js / jsdom environments (missing globals are skipped, never thrown).
 */
export function collectIntegritySignals(scope?: Record<string, unknown>): IntegrityReport {
  const root = (scope ?? (typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {}));
  const tamperedApis: string[] = [];

  const fnProto = (root.Function as { prototype?: { toString?: unknown } } | undefined)?.prototype;
  if (fnProto?.toString && !isLikelyNative(fnProto.toString)) {
    tamperedApis.push('Function.prototype.toString');
  }

  const eventTargetProto = (
    root.EventTarget as { prototype?: { addEventListener?: unknown } } | undefined
  )?.prototype;
  if (eventTargetProto?.addEventListener && !isLikelyNative(eventTargetProto.addEventListener)) {
    tamperedApis.push('EventTarget.prototype.addEventListener');
  }

  const perfProto = (root.Performance as { prototype?: { now?: unknown } } | undefined)?.prototype;
  if (perfProto?.now && !isLikelyNative(perfProto.now)) {
    tamperedApis.push('Performance.prototype.now');
  }

  const navProto = (root.Navigator as { prototype?: object } | undefined)?.prototype;
  if (navProto) {
    try {
      const desc = Object.getOwnPropertyDescriptor(navProto, 'webdriver');
      if (desc?.get && !isLikelyNative(desc.get)) {
        tamperedApis.push('Navigator.prototype.webdriver');
      }
    } catch {
      tamperedApis.push('Navigator.prototype.webdriver');
    }
  }

  let evalLengthOk = true;
  if (typeof root.eval === 'function') {
    try {
      // Standard engine lengths: V8=33, SpiderMonkey=37, JavaScriptCore=39
      const len = Function.prototype.toString.call(root.eval).length;
      evalLengthOk = len >= 30 && len <= 45;
      if (!evalLengthOk) {
        tamperedApis.push('eval.toString');
      }
    } catch {
      evalLengthOk = false;
      tamperedApis.push('eval.toString');
    }
  }

  return {
    tamperedApis,
    nonNativeCount: tamperedApis.length,
    evalLengthOk,
    collectedAt: Date.now(),
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function canonicalMessage(payload: unknown, nonce: string): Uint8Array {
  const raw = JSON.stringify({ nonce, payload });
  return new TextEncoder().encode(raw);
}

export interface AttestedPayload {
  signature: string;
  nonce: string;
  publicKey: JsonWebKey;
}

/**
 * Generates a session-scoped, non-extractable ECDSA P-256 WebCrypto keypair
 * so injected scripts cannot export the client attestation private key.
 */
export class AttestationSigner {
  private keyPair: CryptoKeyPair | null = null;
  private exportedPublic: JsonWebKey | null = null;

  async init(): Promise<JsonWebKey> {
    if (!globalThis.crypto?.subtle) {
      throw new Error('WebCrypto SubtleCrypto is required for AttestationSigner');
    }
    this.keyPair = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, // private key is NON-EXTRACTABLE
      ['sign', 'verify'],
    );
    this.exportedPublic = await globalThis.crypto.subtle.exportKey('jwk', this.keyPair.publicKey);
    return this.exportedPublic;
  }

  async signPayload(payload: unknown, nonce: string): Promise<AttestedPayload> {
    if (!this.keyPair || !this.exportedPublic) {
      await this.init();
    }
    const msg = canonicalMessage(payload, nonce);
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      this.keyPair!.privateKey,
      msg as BufferSource,
    );
    return {
      signature: bytesToBase64Url(new Uint8Array(sigBuf)),
      nonce,
      publicKey: this.exportedPublic!,
    };
  }

  static async verifySignature(
    publicKeyJwk: JsonWebKey,
    payload: unknown,
    nonce: string,
    signatureB64Url: string,
  ): Promise<boolean> {
    try {
      const key = await globalThis.crypto.subtle.importKey(
        'jwk',
        publicKeyJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      const msg = canonicalMessage(payload, nonce);
      const sigBytes = base64UrlToBytes(signatureB64Url);
      return await globalThis.crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        sigBytes as BufferSource,
        msg as BufferSource,
      );
    } catch {
      return false;
    }
  }
}

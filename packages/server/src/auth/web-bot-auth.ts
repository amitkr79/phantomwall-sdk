import { createHmac, timingSafeEqual, verify as cryptoVerify, sign as cryptoSign } from 'crypto';
import type { ChallengeNonceStore } from '../poi/challenge';

export type AgentAlgorithm = 'ed25519' | 'ecdsa-p256-sha256' | 'hmac-sha256';

export interface RegisteredAgent {
  keyId: string;
  agentName: string;
  algorithm: AgentAlgorithm;
  /** Public key PEM for ed25519 / ecdsa-p256-sha256, or shared secret string for hmac-sha256. */
  publicKeyPemOrSecret: string;
  scopes: string[];
  maxRequestsPerMinute: number;
  /** Optional route allowlist (supports '*', '/prefix/*', exact match). */
  allowRoutes?: string[];
}

export interface WebBotAuthRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface AgentAuthResult {
  verified: boolean;
  agent?: RegisteredAgent;
  reason?:
    | 'missing_signature_headers'
    | 'invalid_signature_input'
    | 'unknown_key'
    | 'expired'
    | 'not_yet_valid'
    | 'replayed_nonce'
    | 'invalid_signature';
  nonce?: string;
}

export interface SignWebBotAuthOptions {
  keyId: string;
  algorithm: AgentAlgorithm;
  privateKeyPemOrSecret: string;
  coveredComponents?: string[];
  created?: number;
  expires?: number;
  nonce?: string;
  label?: string;
}

export class AgentKeyRegistry {
  private readonly agents = new Map<string, RegisteredAgent>();

  register(agent: RegisteredAgent): void {
    this.agents.set(agent.keyId, agent);
  }

  get(keyId: string): RegisteredAgent | undefined {
    return this.agents.get(keyId);
  }

  remove(keyId: string): boolean {
    return this.agents.delete(keyId);
  }

  list(): RegisteredAgent[] {
    return Array.from(this.agents.values());
  }
}

function getHeaderValue(headers: Record<string, string | string[] | undefined>, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target || v === undefined) continue;
    return Array.isArray(v) ? v.join(', ') : v;
  }
  return '';
}

function resolveComponentValue(req: WebBotAuthRequest, component: string): string {
  const lower = component.toLowerCase();
  if (lower === '@method') return req.method.toUpperCase();
  if (lower === '@authority') return getHeaderValue(req.headers, 'host') || 'localhost';
  if (lower === '@path') return (req.url || '/').split('?')[0] ?? '/';
  if (lower === '@query') {
    const idx = (req.url || '').indexOf('?');
    return idx >= 0 ? req.url.slice(idx) : '?';
  }
  return getHeaderValue(req.headers, lower);
}

/**
 * Constructs an RFC 9421 canonical signature base string from covered components
 * and the serialized `@signature-params` line.
 */
export function buildSignatureBase(
  req: WebBotAuthRequest,
  coveredComponents: string[],
  params: { keyid: string; alg?: string; created?: number; expires?: number; nonce?: string },
): { base: string; sigParamsValue: string } {
  const compList = coveredComponents.map(c => `"${c.toLowerCase()}"`).join(' ');
  const paramParts: string[] = [];
  if (params.created !== undefined) paramParts.push(`created=${params.created}`);
  if (params.expires !== undefined) paramParts.push(`expires=${params.expires}`);
  if (params.nonce !== undefined) paramParts.push(`nonce="${params.nonce}"`);
  if (params.alg !== undefined) paramParts.push(`alg="${params.alg}"`);
  paramParts.push(`keyid="${params.keyid}"`);

  const sigParamsValue = `(${compList});${paramParts.join(';')}`;
  const lines = coveredComponents.map(c => {
    const name = c.toLowerCase();
    return `"${name}": ${resolveComponentValue(req, name)}`;
  });
  lines.push(`"@signature-params": ${sigParamsValue}`);
  return { base: lines.join('\n'), sigParamsValue };
}

/**
 * Signs an outgoing request using RFC 9421 HTTP Message Signatures (Web Bot Auth).
 */
export function signWebBotAuthRequest(
  req: WebBotAuthRequest,
  options: SignWebBotAuthOptions,
): { signatureInput: string; signature: string } {
  const label = options.label ?? 'sig1';
  const coveredComponents = options.coveredComponents ?? ['@method', '@authority', '@path'];
  const nowSec = Math.floor(Date.now() / 1000);
  const created = options.created ?? nowSec;
  const expires = options.expires ?? created + 300;

  const { base, sigParamsValue } = buildSignatureBase(req, coveredComponents, {
    keyid: options.keyId,
    alg: options.algorithm,
    created,
    expires,
    nonce: options.nonce,
  });

  const data = Buffer.from(base, 'utf8');
  let sigBytes: Buffer;

  if (options.algorithm === 'ed25519') {
    sigBytes = cryptoSign(null, data, options.privateKeyPemOrSecret);
  } else if (options.algorithm === 'ecdsa-p256-sha256') {
    sigBytes = cryptoSign('sha256', data, options.privateKeyPemOrSecret);
  } else {
    sigBytes = createHmac('sha256', options.privateKeyPemOrSecret).update(data).digest();
  }

  return {
    signatureInput: `${label}=${sigParamsValue}`,
    signature: `${label}=:${sigBytes.toString('base64')}:`,
  };
}

interface ParsedSigInput {
  label: string;
  coveredComponents: string[];
  keyid: string;
  alg?: string;
  created?: number;
  expires?: number;
  nonce?: string;
}

function parseSignatureInput(raw: string): ParsedSigInput | null {
  const m = raw.match(/^([a-z0-9_-]+)=\(([^)]*)\);(.+)$/i);
  if (!m) return null;
  const label = m[1]!;
  const compRaw = m[2]!.trim();
  const coveredComponents = compRaw
    ? compRaw
        .split(/\s+/)
        .map(s => s.replace(/^"|"$/g, '').toLowerCase())
        .filter(Boolean)
    : [];

  const paramsRaw = m[3]!;
  const keyidMatch = paramsRaw.match(/keyid="([^"]+)"/);
  if (!keyidMatch) return null;

  const algMatch = paramsRaw.match(/alg="([^"]+)"/);
  const nonceMatch = paramsRaw.match(/nonce="([^"]+)"/);
  const createdMatch = paramsRaw.match(/created=(\d+)/);
  const expiresMatch = paramsRaw.match(/expires=(\d+)/);

  return {
    label,
    coveredComponents,
    keyid: keyidMatch[1]!,
    alg: algMatch?.[1],
    nonce: nonceMatch?.[1],
    created: createdMatch ? Number(createdMatch[1]) : undefined,
    expires: expiresMatch ? Number(expiresMatch[1]) : undefined,
  };
}

function parseSignatureHeader(raw: string, label: string): Buffer | null {
  const re = new RegExp(`(?:^|,\\s*)${label}=:([A-Za-z0-9+/=]+):`);
  const m = raw.match(re);
  if (!m) return null;
  return Buffer.from(m[1]!, 'base64');
}

/**
 * Verifies an incoming request carrying RFC 9421 `Signature-Input` and `Signature` headers
 * against an AgentKeyRegistry with timestamp window and optional nonce replay protection.
 */
export function verifyWebBotAuth(
  req: WebBotAuthRequest,
  registry: AgentKeyRegistry,
  options: { nonceStore?: ChallengeNonceStore; maxClockSkewSec?: number } = {},
): AgentAuthResult {
  const sigInputRaw = getHeaderValue(req.headers, 'signature-input');
  const sigRaw = getHeaderValue(req.headers, 'signature');
  if (!sigInputRaw || !sigRaw) {
    return { verified: false, reason: 'missing_signature_headers' };
  }

  const parsed = parseSignatureInput(sigInputRaw);
  if (!parsed) {
    return { verified: false, reason: 'invalid_signature_input' };
  }

  const agent = registry.get(parsed.keyid);
  if (!agent) {
    return { verified: false, reason: 'unknown_key' };
  }

  const sigBytes = parseSignatureHeader(sigRaw, parsed.label);
  if (!sigBytes || sigBytes.length === 0) {
    return { verified: false, reason: 'invalid_signature' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const skew = options.maxClockSkewSec ?? 60;
  if (parsed.created !== undefined && parsed.created > nowSec + skew) {
    return { verified: false, reason: 'not_yet_valid' };
  }
  if (parsed.expires !== undefined && parsed.expires < nowSec - skew) {
    return { verified: false, reason: 'expired' };
  }

  const { base } = buildSignatureBase(req, parsed.coveredComponents, {
    keyid: parsed.keyid,
    alg: parsed.alg,
    created: parsed.created,
    expires: parsed.expires,
    nonce: parsed.nonce,
  });

  const data = Buffer.from(base, 'utf8');
  let valid = false;

  try {
    if (agent.algorithm === 'ed25519') {
      valid = cryptoVerify(null, data, agent.publicKeyPemOrSecret, sigBytes);
    } else if (agent.algorithm === 'ecdsa-p256-sha256') {
      valid = cryptoVerify('sha256', data, agent.publicKeyPemOrSecret, sigBytes);
    } else {
      const expected = createHmac('sha256', agent.publicKeyPemOrSecret).update(data).digest();
      valid = expected.length === sigBytes.length && timingSafeEqual(expected, sigBytes);
    }
  } catch {
    valid = false;
  }

  if (!valid) {
    return { verified: false, reason: 'invalid_signature' };
  }

  if (parsed.nonce && options.nonceStore) {
    const expMs = (parsed.expires ?? nowSec + 300) * 1000;
    if (!options.nonceStore.consume(`wba:${agent.keyId}:${parsed.nonce}`, expMs)) {
      return { verified: false, reason: 'replayed_nonce' };
    }
  }

  return { verified: true, agent, nonce: parsed.nonce };
}

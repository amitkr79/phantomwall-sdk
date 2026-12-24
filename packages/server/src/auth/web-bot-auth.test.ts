import { describe, it, expect } from 'vitest';
import { generateKeyPairSync } from 'crypto';
import {
  AgentKeyRegistry,
  signWebBotAuthRequest,
  verifyWebBotAuth,
} from './web-bot-auth';
import { ChallengeNonceStore } from '../poi/challenge';
import { PhantomwallMiddleware, type NormalizedResponse } from '../middleware/phantomwall-middleware';

function mockResponse(): NormalizedResponse & { headers: Record<string, string>; body: string } {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(body?: string) {
      if (body) this.body = body;
    },
  };
}

describe('RFC 9421 Web Bot Auth Gateway', () => {
  it('signs and verifies Ed25519 requests, rejects tampered path and replayed nonce', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const registry = new AgentKeyRegistry();
    registry.register({
      keyId: 'agent-ed-1',
      agentName: 'research-agent',
      algorithm: 'ed25519',
      publicKeyPemOrSecret: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      scopes: ['read:docs'],
      maxRequestsPerMinute: 60,
    });

    const baseReq = {
      method: 'GET',
      url: '/api/data',
      headers: { host: 'example.com' },
    };
    const signed = signWebBotAuthRequest(baseReq, {
      keyId: 'agent-ed-1',
      algorithm: 'ed25519',
      privateKeyPemOrSecret: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      nonce: 'n-123',
    });

    const nonceStore = new ChallengeNonceStore();
    const ok = verifyWebBotAuth(
      {
        ...baseReq,
        headers: {
          ...baseReq.headers,
          'signature-input': signed.signatureInput,
          signature: signed.signature,
        },
      },
      registry,
      { nonceStore },
    );
    expect(ok.verified).toBe(true);
    expect(ok.agent?.agentName).toBe('research-agent');

    // Replay with same nonce must fail
    const replay = verifyWebBotAuth(
      {
        ...baseReq,
        headers: {
          ...baseReq.headers,
          'signature-input': signed.signatureInput,
          signature: signed.signature,
        },
      },
      registry,
      { nonceStore },
    );
    expect(replay.verified).toBe(false);
    expect(replay.reason).toBe('replayed_nonce');

    // Tampered path must fail
    const tampered = verifyWebBotAuth(
      {
        ...baseReq,
        url: '/api/admin',
        headers: {
          ...baseReq.headers,
          'signature-input': signed.signatureInput,
          signature: signed.signature,
        },
      },
      registry,
    );
    expect(tampered.verified).toBe(false);
    expect(tampered.reason).toBe('invalid_signature');
  });

  it('rejects expired HMAC-SHA256 signatures and authorizes valid signed AI agents in middleware', async () => {
    const registry = new AgentKeyRegistry();
    registry.register({
      keyId: 'agent-hmac-1',
      agentName: 'partner-crawler',
      algorithm: 'hmac-sha256',
      publicKeyPemOrSecret: 'super-shared-secret',
      scopes: ['read:public'],
      maxRequestsPerMinute: 30,
      allowRoutes: ['/api/*'],
    });

    const past = Math.floor(Date.now() / 1000) - 600;
    const expiredSigned = signWebBotAuthRequest(
      { method: 'GET', url: '/api/feed', headers: { host: 'example.com' } },
      {
        keyId: 'agent-hmac-1',
        algorithm: 'hmac-sha256',
        privateKeyPemOrSecret: 'super-shared-secret',
        created: past - 60,
        expires: past,
      },
    );
    const expiredRes = verifyWebBotAuth(
      {
        method: 'GET',
        url: '/api/feed',
        headers: {
          host: 'example.com',
          'signature-input': expiredSigned.signatureInput,
          signature: expiredSigned.signature,
        },
      },
      registry,
    );
    expect(expiredRes.verified).toBe(false);
    expect(expiredRes.reason).toBe('expired');

    const authorizedEvents: Array<Record<string, unknown>> = [];
    const mw = new PhantomwallMiddleware({
      config: { logging: { level: 'silent' } },
      debugHeaders: true,
      agentAuth: { registry },
    });
    mw.on('agent_authorized', (ev) => authorizedEvents.push(ev));

    // Unsigned GPTBot -> blocked (403)
    const unsignedRes = mockResponse();
    await mw.handle(
      { ip: '198.51.100.90', method: 'GET', url: '/api/feed', headers: { 'user-agent': 'GPTBot/1.0', host: 'example.com' } },
      unsignedRes,
    );
    expect(unsignedRes.statusCode).toBe(403);

    // Valid RFC 9421 signed GPTBot -> authorized (200 allow)
    const validSigned = signWebBotAuthRequest(
      { method: 'GET', url: '/api/feed', headers: { host: 'example.com' } },
      {
        keyId: 'agent-hmac-1',
        algorithm: 'hmac-sha256',
        privateKeyPemOrSecret: 'super-shared-secret',
        nonce: 'ok-1',
      },
    );
    const signedRes = mockResponse();
    const out = await mw.handle(
      {
        ip: '198.51.100.90',
        method: 'GET',
        url: '/api/feed',
        headers: {
          'user-agent': 'GPTBot/1.0',
          host: 'example.com',
          'signature-input': validSigned.signatureInput,
          signature: validSigned.signature,
        },
      },
      signedRes,
    );
    expect(out).not.toBeNull();
    expect(out!.assessment.decision.action).toBe('allow');
    expect(signedRes.headers['x-phantomwall-agent']).toBe('partner-crawler');
    expect(authorizedEvents).toHaveLength(1);
  });
});

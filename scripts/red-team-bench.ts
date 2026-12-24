import { performance } from 'perf_hooks';
import { createHash, generateKeyPairSync } from 'crypto';
import {
  Phantomwall,
  analyzeProtocolConsistency,
  evaluateBrowserEnvironment,
  evaluateClickEvent,
  computeThreatScore,
} from '../packages/core/src/index';
import {
  PhantomwallMiddleware,
  AgentKeyRegistry,
  signWebBotAuthRequest,
  solveShardProof,
  ChallengeNonceStore,
  createSignedChallenge,
  verifyAndConsumeChallenge,
  type NormalizedResponse,
} from '../packages/server/src/index';
import {
  splitFramesNPhaseRGBA,
  evaluateMultiPhaseMetrics,
} from '../packages/client/src/anti-vision/anti-vision';

interface CaseResult {
  name: string;
  kind: 'attack' | 'legit';
  passed: boolean;
  latencyMs: number;
  detail: string;
}

function mockRes(): NormalizedResponse & { headers: Record<string, string>; body: string } {
  const headers: Record<string, string> = {};
  return {
    statusCode: 200,
    headers,
    body: '',
    setHeader(n, v) {
      headers[n.toLowerCase()] = v;
    },
    getHeader(n) {
      return headers[n.toLowerCase()];
    },
    end(b) {
      if (b) this.body = b;
    },
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

async function runCase(
  name: string,
  kind: 'attack' | 'legit',
  fn: () => Promise<{ ok: boolean; detail: string }> | { ok: boolean; detail: string },
): Promise<CaseResult> {
  const start = performance.now();
  const { ok, detail } = await fn();
  const latencyMs = Number((performance.now() - start).toFixed(3));
  return { name, kind, passed: ok, latencyMs, detail };
}

async function main(): Promise<void> {
  const results: CaseResult[] = [];
  const core = new Phantomwall({ logging: { level: 'silent' } });

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const registry = new AgentKeyRegistry();
  registry.register({
    keyId: 'bench-agent-1',
    agentName: 'verified-bench-agent',
    algorithm: 'ed25519',
    publicKeyPemOrSecret: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    scopes: ['read:all'],
    maxRequestsPerMinute: 100,
  });

  const mw = new PhantomwallMiddleware({
    config: {
      mode: 'hybrid',
      seo: { allowVerifiedSearchBots: true, verifyViaDNS: false, verifyViaASN: true, allowedBotPatterns: ['googlebot'] },
      logging: { level: 'silent' },
    },
    poiSecret: 'red-team-bench-secret',
    fragmentProofDifficulty: 2,
    agentAuth: { registry },
    debugHeaders: true,
  });

  // ── Attacks ──

  results.push(await runCase('T1: GPTBot unsigned crawler', 'attack', async () => {
    const res = mockRes();
    await mw.handle({ ip: '203.0.113.1', method: 'GET', url: '/data', headers: { 'user-agent': 'GPTBot/1.0' } }, res);
    return { ok: res.statusCode === 403, detail: `status=${res.statusCode}` };
  }));

  results.push(await runCase('T2: Spoofed Googlebot UA (bad IP)', 'attack', async () => {
    const res = mockRes();
    await mw.handle(
      {
        ip: '203.0.113.2',
        method: 'GET',
        url: '/data',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      },
      res,
    );
    const ok = res.headers['x-phantomwall-seo'] === 'unverified';
    return { ok, detail: `seo=${res.headers['x-phantomwall-seo']}` };
  }));

  results.push(await runCase('T2: Fake Upgrade: websocket bypass', 'attack', async () => {
    const res = mockRes();
    await mw.handle(
      { ip: '203.0.113.3', method: 'GET', url: '/data', headers: { upgrade: 'websocket', 'user-agent': 'GPTBot/1.0' } },
      res,
    );
    return { ok: res.statusCode === 403, detail: `status=${res.statusCode}` };
  }));

  results.push(await runCase('T2: Fake GET multipart bypass', 'attack', async () => {
    const res = mockRes();
    await mw.handle(
      {
        ip: '203.0.113.4',
        method: 'GET',
        url: '/data',
        headers: { 'content-type': 'multipart/form-data', 'user-agent': 'GPTBot/1.0' },
      },
      res,
    );
    return { ok: res.statusCode === 403, detail: `status=${res.statusCode}` };
  }));

  results.push(await runCase('T2: Untrusted X-JA4-Hash spoof ignored', 'attack', async () => {
    const out = await core.evaluate({
      ip: '203.0.113.5',
      method: 'GET',
      url: '/data',
      headers: { 'x-ja4-hash': 't13d1516_a0e9f5d6_e5627efa' },
    });
    const usedTls = out.assessment.signals.some(s => s.source.startsWith('tls:'));
    return { ok: !usedTls, detail: `tlsSignalUsed=${usedTls}` };
  }));

  results.push(await runCase('T2: UA/Client-Hints/TLS mismatch', 'attack', () => {
    const sig = analyzeProtocolConsistency({
      ip: '203.0.113.6',
      method: 'GET',
      url: '/data',
      headers: {
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/127.0',
        'sec-ch-ua': '"Google Chrome";v="126"',
        'sec-ch-ua-platform': '"Windows"',
      },
      tlsFingerprint: 't10i040200_111122223333_444455556666',
    });
    const score = sig ? computeThreatScore([sig]) : 0;
    return { ok: sig !== null && score >= 60, detail: `score=${score}` };
  }));

  results.push(await runCase('T3: Stealth headless + tampered prototypes', 'attack', () => {
    const res = evaluateBrowserEnvironment({
      webdriver: false,
      webglRenderer: 'ANGLE (Intel UHD)',
      automationGlobals: [],
      chromeObjectPresent: true,
      claimsChrome: true,
      languagesCount: 2,
      outerWidth: 1280,
      outerHeight: 720,
      cdpRuntimeLeak: false,
      permissionsMismatch: false,
      tamperedApis: ['Performance.prototype.now', 'Navigator.prototype.webdriver'],
      nonNativePrototypes: 2,
    });
    return { ok: res.score >= 0.9, detail: `score=${res.score} reasons=${res.reasons.join(',')}` };
  }));

  results.push(await runCase('T4: Synthetic teleport click agent', 'attack', () => {
    const res = evaluateClickEvent({
      isTrusted: false,
      x: 100,
      y: 200,
      trailCount: 0,
      centerOffsetPx: 0,
      dwellMs: 0,
      hadPointerDown: false,
      hadMouseDown: false,
      timeSinceLoadMs: 80,
    });
    return { ok: res.score >= 0.9, detail: `score=${res.score}` };
  }));

  results.push(await runCase('T4: PoI challenge replay attack', 'attack', () => {
    const store = new ChallengeNonceStore();
    const ch = createSignedChallenge('bench-secret', 'sess-replay', { ttlMs: 10_000 });
    const first = verifyAndConsumeChallenge('bench-secret', ch, 'sess-replay', store);
    const second = verifyAndConsumeChallenge('bench-secret', ch, 'sess-replay', store);
    return { ok: first.valid && !second.valid && second.reason === 'replayed', detail: `replay=${second.reason}` };
  }));

  results.push(await runCase('T4: Un-mined sequential shard drain', 'attack', async () => {
    const pageRes = mockRes();
    const evalRes = await mw.handle(
      {
        ip: '203.0.113.10',
        method: 'GET',
        url: '/frag',
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
          'sec-ch-ua': '"Google Chrome";v="126"',
          'sec-ch-ua-platform': '"Windows"',
          'sec-fetch-mode': 'navigate',
          'accept-language': 'en-US',
          'accept-encoding': 'gzip',
        },
      },
      pageRes,
    );
    const sid = evalRes!.session.id;
    const cookie = `__phantomwall_sid=${sid}`;
    mw.fragments.prepare(sid, 'bench-key', 'A'.repeat(1200));

    const s0Res = mockRes();
    await mw.handle({ ip: '203.0.113.10', method: 'POST', url: '/__phantomwall/shard', headers: { cookie }, body: { shardIndex: 0 } }, s0Res);
    const s0 = JSON.parse(s0Res.body) as { nextChallenge: string };
    const unmined = createHash('sha256').update(`ack:${s0.nextChallenge}`).digest('hex');

    const badRes = mockRes();
    await mw.handle(
      { ip: '203.0.113.10', method: 'POST', url: '/__phantomwall/shard', headers: { cookie }, body: { shardIndex: 1, interactionProof: unmined } },
      badRes,
    );
    const goodProof = solveShardProof(s0.nextChallenge, 2);
    const goodRes = mockRes();
    await mw.handle(
      { ip: '203.0.113.10', method: 'POST', url: '/__phantomwall/shard', headers: { cookie }, body: { shardIndex: 1, interactionProof: goodProof } },
      goodRes,
    );
    return { ok: badRes.statusCode === 403 && goodRes.statusCode === 200, detail: `unmined=${badRes.statusCode}, mined=${goodRes.statusCode}` };
  }));

  results.push(await runCase('T4: Anti-Vision v2 defeats 2-frame averaging', 'attack', () => {
    const w = 32;
    const h = 32;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < src.length; i += 4) {
      src[i] = 128;
      src[i + 1] = 128;
      src[i + 2] = 128;
      src[i + 3] = 255;
    }
    const { frames } = splitFramesNPhaseRGBA(src, w, h, { seed: 'rt-bench', phases: 3, noiseAmplitude: 54 });
    const metrics = evaluateMultiPhaseMetrics(src, frames);
    const ok = metrics.fullBlendMae === 0 && metrics.twoFrameAvgMae > 8;
    return { ok, detail: `fullMAE=${metrics.fullBlendMae} 2frameMAE=${metrics.twoFrameAvgMae}` };
  }));

  // ── Legitimate Baselines ──

  results.push(await runCase('Legit: Real Chrome human navigation', 'legit', async () => {
    const res = mockRes();
    const out = await mw.handle(
      {
        ip: '198.51.100.1',
        method: 'GET',
        url: '/docs',
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
          'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126"',
          'sec-ch-ua-platform': '"Windows"',
          'sec-ch-ua-mobile': '?0',
          'sec-fetch-mode': 'navigate',
          'accept-language': 'en-US,en;q=0.9',
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      res,
    );
    return { ok: out !== null && res.statusCode === 200, detail: `status=${res.statusCode} action=${out?.assessment.decision.action}` };
  }));

  results.push(await runCase('Legit: Verified Googlebot (ASN)', 'legit', async () => {
    const res = mockRes();
    const out = await mw.handle(
      {
        ip: '66.249.66.1',
        method: 'GET',
        url: '/blog/post',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      },
      res,
    );
    return { ok: out !== null && res.headers['x-phantomwall-seo'] === 'verified:googlebot:asn', detail: `seo=${res.headers['x-phantomwall-seo']}` };
  }));

  results.push(await runCase('Legit: RFC 9421 signed AI agent', 'legit', async () => {
    const signed = signWebBotAuthRequest(
      { method: 'GET', url: '/api/docs', headers: { host: 'example.com' } },
      {
        keyId: 'bench-agent-1',
        algorithm: 'ed25519',
        privateKeyPemOrSecret: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        nonce: 'bench-nonce-1',
      },
    );
    const res = mockRes();
    const out = await mw.handle(
      {
        ip: '198.51.100.50',
        method: 'GET',
        url: '/api/docs',
        headers: {
          'user-agent': 'GPTBot/1.0',
          host: 'example.com',
          'signature-input': signed.signatureInput,
          signature: signed.signature,
        },
      },
      res,
    );
    return {
      ok: out !== null && out.assessment.decision.action === 'allow' && res.headers['x-phantomwall-agent'] === 'verified-bench-agent',
      detail: `agent=${res.headers['x-phantomwall-agent']}`,
    };
  }));

  await core.destroy();

  // ── Report ──
  const attacks = results.filter(r => r.kind === 'attack');
  const legits = results.filter(r => r.kind === 'legit');
  const tp = attacks.filter(r => r.passed).length;
  const fp = legits.filter(r => !r.passed).length;
  const tpr = ((tp / attacks.length) * 100).toFixed(1);
  const fpr = ((fp / legits.length) * 100).toFixed(1);
  const p99 = percentile(results.map(r => r.latencyMs), 99).toFixed(2);

  console.log('\n=== PhantomWall Red-Team Benchmark ===\n');
  for (const r of results) {
    const mark = r.passed ? 'PASS' : 'FAIL';
    console.log(`[${mark}] [${r.kind.padEnd(6)}] ${r.name.padEnd(44)} ${String(r.latencyMs).padStart(6)}ms  ${r.detail}`);
  }
  console.log(`\nSummary: TPR=${tpr}% (${tp}/${attacks.length}) | FPR=${fpr}% (${fp}/${legits.length}) | p99=${p99}ms\n`);

  if (results.some(r => !r.passed)) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

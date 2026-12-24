/**
 * Example: Phantomwall with generic Node.js http server
 *
 * Run: npx tsx examples/generic/server.ts
 */
import http from 'node:http';
import { genericAdapter } from '@phantomwall/server/generic';

const phantomwall = genericAdapter({
  mode: 'hybrid',
  detection: {
    behavioral: true,
    fingerprint: true,
    rateAnalysis: true,
    tlsFingerprint: false,
  },
  protection: {
    domShapeshifting: true,
    contentFragments: false,
    proofOfInteraction: true,
    watermarking: true,
    poisoning: false,
  },
  thresholds: {
    challengeAt: 40,
    degradeAt: 60,
    poisonAt: 75,
    blockAt: 90,
  },
  allowlist: [],
  seo: {
    allowVerifiedSearchBots: true,
    verifyViaDNS: true,
    verifyViaASN: true,
    allowedBotPatterns: ['googlebot', 'bingbot'],
  },
  logging: { level: 'info' },
});

const server = http.createServer((req, res) => {
  phantomwall(req, res, () => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`
      <!DOCTYPE html>
      <html>
      <head><title>Phantomwall + Node.js http</title></head>
      <body>
        <h1>Protected by Phantomwall</h1>
        <p>No framework required.</p>
      </body>
      </html>
    `);
  });
});

server.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
});

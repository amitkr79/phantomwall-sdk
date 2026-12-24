/**
 * Example: Phantomwall with Fastify
 */
import Fastify from 'fastify';
import { fastifyAdapter } from '@phantomwall/server/fastify';

const app = Fastify({ logger: true });

app.register(fastifyAdapter({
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
}));

app.get('/', async () => {
  return `
    <!DOCTYPE html>
    <html>
    <head><title>Phantomwall + Fastify</title></head>
    <body>
      <h1>Protected by Phantomwall</h1>
      <p>Sensitive pricing: $499.00/month</p>
    </body>
    </html>
  `;
});

app.listen({ port: 3000 });

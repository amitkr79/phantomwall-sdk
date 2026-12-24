/**
 * Example: Phantomwall with Koa
 */
import Koa from 'koa';
import { koaAdapter } from '@phantomwall/server/koa';

const app = new Koa();

app.use(koaAdapter({
  mode: 'canvas',
  detection: {
    behavioral: true,
    fingerprint: true,
    rateAnalysis: true,
    tlsFingerprint: false,
  },
  protection: {
    domShapeshifting: false,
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
    allowVerifiedSearchBots: false,
    verifyViaDNS: false,
    verifyViaASN: false,
    allowedBotPatterns: [],
  },
  logging: { level: 'info' },
}));

app.use(async (ctx) => {
  ctx.body = `
    <!DOCTYPE html>
    <html>
    <head><title>Phantomwall + Koa (Canvas Mode)</title></head>
    <body>
      <h1>Banking Dashboard</h1>
      <p>Account Balance: $12,450.00</p>
      <p>This content is rendered to canvas — no DOM to scrape.</p>
    </body>
    </html>
  `;
});

app.listen(3000);

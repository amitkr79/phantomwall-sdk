/**
 * Example: Phantomwall with Express
 *
 * Run: npx tsx examples/express/server.ts
 */
import express from 'express';
import { createPhantomwallMiddleware } from '@phantomwall/server';

const app = express();

// Initialize Phantomwall with configuration
const phantomwall = createPhantomwallMiddleware({
  mode: 'hybrid',

  detection: {
    behavioral: true,
    fingerprint: true,
    rateAnalysis: true,
    tlsFingerprint: true,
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

  seo: {
    allowVerifiedSearchBots: true,
    verifyViaDNS: true,
    verifyViaASN: true,
    allowedBotPatterns: ['googlebot', 'bingbot'],
  },

  allowlist: [
    { type: 'ip', value: '127.0.0.1', reason: 'localhost' },
  ],

  logging: {
    level: 'info',
    onThreat: (assessment) => {
      console.log(
        `[Phantomwall] Session ${assessment.sessionId}: ` +
        `score=${assessment.score} action=${assessment.decision.action}`
      );
    },
  },
});

// Apply Phantomwall middleware
app.use(phantomwall);

// Your normal routes — Phantomwall handles everything transparently
app.get('/', (_req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head><title>Protected Page</title></head>
    <body>
      <h1>This content is protected by Phantomwall</h1>
      <p>Price: $299.99</p>
      <p>Stock: 1,247 units</p>
      <p>Next sale: January 15, 2025</p>
    </body>
    </html>
  `);
});

app.get('/api/products', (_req, res) => {
  res.json({
    products: [
      { id: 1, name: 'Widget Pro', price: 299.99 },
      { id: 2, name: 'Widget Lite', price: 149.99 },
    ],
  });
});

app.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
  console.log('Phantomwall active — AI scrapers will be detected and mitigated');
});

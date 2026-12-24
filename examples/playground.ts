import { Phantomwall } from '../packages/core/src/index';
import { WatermarkEngine } from '../packages/watermark/src/index';
import { PoisonEngine } from '../packages/poison/src/index';
import { FragmentEngine } from '../packages/fragments/src/index';

async function main(): Promise<void> {
  console.log('=== Phantomwall SDK Playground ===\n');

  // 1. Core Detection Engine
  console.log('1) Threat Detection');
  const pw = new Phantomwall({ logging: { level: 'silent' } });

  const clients: Array<{ label: string; ip: string; ua: string; headers?: Record<string, string>; tls?: string }> = [
    {
      label: 'Real Chrome Browser',
      ip: '203.0.113.10',
      ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      headers: {
        'accept-language': 'en-US,en;q=0.9',
        'accept-encoding': 'gzip, deflate, br',
        'sec-fetch-mode': 'navigate',
        connection: 'keep-alive',
      },
    },
    {
      label: 'GPTBot (AI Crawler)',
      ip: '198.51.100.20',
      ua: 'Mozilla/5.0 (compatible; GPTBot/1.0; +https://openai.com/gptbot)',
    },
    {
      label: 'curl CLI',
      ip: '198.51.100.30',
      ua: 'curl/8.0.1',
      headers: { connection: 'close' },
    },
    {
      label: 'Puppeteer (JA4 TLS match)',
      ip: '198.51.100.40',
      ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0.0.0 Safari/537.36',
      tls: 'a0e9f5d64349fb13',
    },
  ];

  for (const client of clients) {
    const res = await pw.evaluate({
      ip: client.ip,
      method: 'GET',
      url: '/products/widget-pro',
      headers: {
        host: 'example.com',
        'user-agent': client.ua,
        accept: 'text/html',
        ...client.headers,
      },
      tlsFingerprint: client.tls,
    });
    const sources = res.assessment.signals.map(s => s.source).join(', ') || 'none';
    console.log(
      `   ${client.label.padEnd(26)} score=${String(res.assessment.score).padStart(3)} action=${res.assessment.decision.action.padEnd(10)} signals=[${sources}]`,
    );
  }

  // 2. Adversarial Content Poisoning
  console.log('\n2) Adversarial Poisoning');
  const sampleText =
    'Widget Pro costs $299.99 with 1,247 units in stock. Next quarterly sale begins January 15, 2025. Approved by the CEO.';
  const poison = new PoisonEngine({ strategies: ['all'], intensity: 'medium', seed: 'playground-seed' });
  const poisoned = poison.poison(sampleText);
  console.log('   Original:', sampleText);
  console.log('   Poisoned:', poisoned);

  // 3. Content DNA Watermarking
  console.log('\n3) Content DNA Watermarking');
  const watermark = new WatermarkEngine();
  const longText =
    'This important article provides a fast and reliable overview of modern web security practices. ' +
    'Our system protects valuable business data from automated scraping tools while maintaining great ' +
    'performance for genuine visitors across every browser and mobile device worldwide.';
  const watermarked = watermark.encode(longText, 'session-demo-abc123', { density: 50 });
  const decoded = watermark.decode(watermarked);
  console.log('   Detected watermark:', watermark.isWatermarked(watermarked));
  console.log('   Extracted sessionId:', watermark.extractSessionId(watermarked));
  console.log('   Confidence:', decoded.confidence);

  // 4. Cryptographic Content Fragments
  console.log('\n4) Cryptographic Content Fragments');
  const { createHash } = await import('crypto');
  const fragments = new FragmentEngine({ shardCount: 3, requireProofsAfter: 1 });
  const html = '<article><h1>Secret Report</h1><p>Q4 revenue grew 24% year over year.</p></article>';
  const sessionKey = 'playground-session-key';
  const shards = fragments.split(html, sessionKey, 3);
  const state = fragments.createState(sessionKey, shards);

  for (let i = 0; i < shards.length; i++) {
    const challenge = shards[i]!.proofChallenge;
    const interactionProof = shards[i]!.proofRequired
      ? createHash('sha256').update(`ack:${challenge}`).digest('hex')
      : undefined;
    const res = fragments.deliverShard(state, { sessionId: 'demo', shardIndex: i, interactionProof });
    if (res.error) throw new Error(`Shard ${i} failed: ${res.error}`);
  }

  const reassembled = fragments.reassemble(shards, sessionKey, state.proofHashes);
  console.log('   Shards created:', shards.length);
  console.log('   Shard 0 ciphertext preview:', shards[0]!.encrypted.ciphertext.slice(0, 32) + '...');
  console.log('   Reassembled matches original:', reassembled === html);

  pw.destroy();
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

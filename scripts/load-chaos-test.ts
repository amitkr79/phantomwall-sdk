/**
 * Real HTTP load, latency overhead, memory stability, and chaos test harness.
 * Run: pnpm test:load
 */
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { performance } from 'perf_hooks';
import { genericPhantomwall, PhantomwallMiddleware } from '../packages/server/src/index';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

async function runHttpLoad(baseUrl: string, totalRequests: number, concurrency: number): Promise<number[]> {
  const latencies: number[] = [];
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= totalRequests) return;
      const start = performance.now();
      const res = await fetch(`${baseUrl}/item/${i % 20}`, {
        headers: {
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
          'accept-language': 'en-US,en;q=0.9',
          'accept-encoding': 'gzip, deflate, br',
          'sec-fetch-mode': 'navigate',
          'x-forwarded-for': `198.51.100.${(i % 200) + 1}`,
        },
      });
      await res.text();
      latencies.push(performance.now() - start);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return latencies.sort((a, b) => a - b);
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

async function main(): Promise<void> {
  const TOTAL = 2000;
  const CONCURRENCY = 25;

  console.log(`\n=== Phantomwall Real HTTP Load & Chaos Suite (${TOTAL} reqs, concurrency=${CONCURRENCY}) ===\n`);

  // 1. Bare baseline server
  const bare = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  const bareUrl = await listen(bare);
  const bareLat = await runHttpLoad(bareUrl, TOTAL, CONCURRENCY);
  await closeServer(bare);

  // 2. Protected server with genericPhantomwall
  const handler = genericPhantomwall({
    rateLimitMax: 100_000,
    config: { logging: { level: 'silent' } },
  });
  const protectedServer = createServer(async (req, res) => {
    const proceed = await handler(req, res);
    if (!proceed) return;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  const protUrl = await listen(protectedServer);

  const memBefore = process.memoryUsage().heapUsed;
  const protLat = await runHttpLoad(protUrl, TOTAL, CONCURRENCY);
  const memAfter = process.memoryUsage().heapUsed;
  await closeServer(protectedServer);

  const bareP99 = percentile(bareLat, 99);
  const protP99 = percentile(protLat, 99);
  const overheadP99 = protP99 - bareP99;
  const heapDeltaMb = (memAfter - memBefore) / (1024 * 1024);

  console.log('1) HTTP Latency (ms)');
  console.log(`   Bare        p50=${percentile(bareLat, 50).toFixed(2)}  p95=${percentile(bareLat, 95).toFixed(2)}  p99=${bareP99.toFixed(2)}`);
  console.log(`   Phantomwall p50=${percentile(protLat, 50).toFixed(2)}  p95=${percentile(protLat, 95).toFixed(2)}  p99=${protP99.toFixed(2)}`);
  console.log(`   p99 overhead: ${overheadP99.toFixed(2)} ms  (heap delta: ${heapDeltaMb.toFixed(2)} MB)`);

  // 3. Chaos test: random plugin crashes must NEVER break requests
  const mw = new PhantomwallMiddleware({
    config: { logging: { level: 'silent' } },
    rateLimitMax: 10_000,
  });
  await mw.phantomwall.use({
    name: 'chaos-plugin',
    weight: 0.5,
    async analyze() {
      if (Math.random() < 0.5) throw new Error('random chaos crash');
      return null;
    },
  });

  let chaosOk = 0;
  for (let i = 0; i < 200; i++) {
    let status = 200;
    await mw.handle(
      {
        ip: `203.0.113.${(i % 100) + 1}`,
        method: 'GET',
        url: '/chaos',
        headers: {
          'user-agent': 'Mozilla/5.0 Chrome/126.0.0.0',
          'accept-language': 'en-US',
          'accept-encoding': 'gzip',
          'sec-fetch-mode': 'navigate',
        },
      },
      {
        get statusCode() { return status; },
        set statusCode(c: number) { status = c; },
        setHeader() {},
        getHeader() { return undefined; },
        end() {},
      },
    );
    if (status < 500) chaosOk++;
  }
  const metrics = mw.phantomwall.getPluginMetrics()['chaos-plugin'];
  mw.phantomwall.destroy();

  console.log('\n2) Chaos Test (50% crashing plugin, 200 requests)');
  console.log(`   Survived without 5xx: ${chaosOk}/200`);
  console.log(`   Plugin errors isolated: ${metrics?.errors ?? 0} / ${metrics?.invocations ?? 0} invocations`);

  if (chaosOk !== 200) {
    process.exitCode = 1;
  }
  console.log('\nDONE.\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

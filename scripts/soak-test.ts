/**
 * Configurable 24-hour soak test harness for memory leak, session GC, and latency drift detection.
 *
 * Full 24h staging run:  npx tsx scripts/soak-test.ts --duration-seconds=86400 --rps=1000
 * Quick local smoke run: npx tsx scripts/soak-test.ts --duration-seconds=3 --rps=200
 */
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { performance } from 'perf_hooks';
import { genericPhantomwall } from '../packages/server/src/index';

function parseArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? Number(match.slice(prefix.length)) : fallback;
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main(): Promise<void> {
  const durationSec = parseArg('duration-seconds', 86_400);
  const targetRps = parseArg('rps', 1_000);
  const reportIntervalSec = Math.max(1, parseArg('report-interval', Math.min(60, durationSec)));

  const handler = genericPhantomwall({
    rateLimitMax: 10_000_000,
    config: { logging: { level: 'silent' } },
  });

  const server = createServer(async (req, res) => {
    const proceed = await handler(req, res);
    if (!proceed) return;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const startedAt = Date.now();
  const endAt = startedAt + durationSec * 1000;
  let nextReportAt = startedAt + reportIntervalSec * 1000;
  let windowLatencies: number[] = [];
  let totalReqs = 0;
  let totalErrors = 0;
  const initialHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);

  console.log(`Starting soak test: duration=${durationSec}s targetRps=${targetRps} initialHeap=${initialHeapMb.toFixed(1)}MB`);

  const batchSize = Math.max(1, Math.min(50, Math.floor(targetRps / 10)));
  const batchDelayMs = Math.max(1, Math.floor((batchSize / targetRps) * 1000));

  while (Date.now() < endAt) {
    const batch = Array.from({ length: batchSize }, async (_, idx) => {
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/soak/${(totalReqs + idx) % 10}`, {
          headers: {
            'user-agent': 'Mozilla/5.0 Chrome/126.0',
            'accept-language': 'en-US',
            'accept-encoding': 'gzip',
            'sec-fetch-mode': 'navigate',
            'x-forwarded-for': `198.51.100.${((totalReqs + idx) % 250) + 1}`,
          },
        });
        await res.text();
        windowLatencies.push(performance.now() - t0);
      } catch {
        totalErrors++;
      }
    });
    await Promise.all(batch);
    totalReqs += batchSize;

    if (Date.now() >= nextReportAt) {
      windowLatencies.sort((a, b) => a - b);
      const heapMb = process.memoryUsage().heapUsed / (1024 * 1024);
      console.log(
        `[${Math.floor((Date.now() - startedAt) / 1000)}s] reqs=${totalReqs} errors=${totalErrors} ` +
          `heap=${heapMb.toFixed(1)}MB p50=${pct(windowLatencies, 50).toFixed(2)}ms p99=${pct(windowLatencies, 99).toFixed(2)}ms`,
      );
      windowLatencies = [];
      nextReportAt += reportIntervalSec * 1000;
    }

    await new Promise((r) => setTimeout(r, batchDelayMs));
  }

  await new Promise<void>((r, rej) => server.close((err) => (err ? rej(err) : r())));
  const finalHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  console.log(`Soak complete: reqs=${totalReqs} errors=${totalErrors} heapDelta=${(finalHeapMb - initialHeapMb).toFixed(2)}MB`);
  if (totalErrors > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { decodeWatermark } from './dna/decoder';
import { scanCorpus, generateReport } from './forensics/scanner';

function run(): void {
  const [, , command, target] = process.argv;

  if (!command || !target) {
    console.error('Usage: watermark <decode <file> | scan <directory>>');
    process.exit(1);
  }

  if (command === 'decode') {
    const text = readFileSync(target, 'utf-8');
    const decoded = decodeWatermark(text);
    console.log(generateReport(decoded, target));
    return;
  }

  if (command === 'scan') {
    const docs: Array<{ label: string; text: string }> = [];
    for (const entry of readdirSync(target)) {
      const full = join(target, entry);
      if (statSync(full).isFile() && /\.(txt|md|html|json|csv)$/i.test(entry)) {
        docs.push({ label: full, text: readFileSync(full, 'utf-8') });
      }
    }
    const hits = scanCorpus(docs);
    console.log(`Scanned ${docs.length} file(s), found ${hits.length} watermarked file(s).`);
    for (const hit of hits) {
      console.log(`- ${hit.label}: sessionId=${hit.sessionId ?? 'partial'} confidence=${(hit.confidence * 100).toFixed(1)}%`);
    }
    return;
  }

  console.error(`Unknown command: ${command}`);
  process.exit(1);
}

run();

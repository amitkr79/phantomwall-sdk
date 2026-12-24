import { readFileSync, statSync, existsSync } from 'fs';
import { gzipSync } from 'zlib';
import { resolve } from 'path';

interface Budget {
  package: string;
  entry: string;
  maxSize: string;
  maxGzip: string;
  critical: boolean;
  note: string;
}

interface BudgetConfig {
  budgets: Budget[];
}

function parseSize(size: string): number {
  const match = size.match(/^(\d+(?:\.\d+)?)\s*(kb|mb|b)$/i);
  if (!match) throw new Error(`Invalid size format: ${size}`);
  const value = parseFloat(match[1]!);
  const unit = match[2]!.toLowerCase();
  if (unit === 'b') return value;
  if (unit === 'kb') return value * 1024;
  if (unit === 'mb') return value * 1024 * 1024;
  return value;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
}

function getGzipSize(filePath: string): number {
  const content = readFileSync(filePath);
  return gzipSync(content, { level: 9 }).length;
}

const root = resolve(import.meta.dirname ?? __dirname, '..');
const config: BudgetConfig = JSON.parse(
  readFileSync(resolve(root, 'configs/size-budget.json'), 'utf-8'),
);

const COL = { pkg: 28, size: 12, gzip: 12, budget: 14, status: 10 };

function pad(str: string, len: number): string {
  return str.padEnd(len);
}

console.log('\n  Phantomwall SDK — Bundle Size Report\n');
console.log(
  `  ${pad('Package', COL.pkg)} ${pad('Minified', COL.size)} ${pad('Gzipped', COL.gzip)} ${pad('Budget', COL.budget)} ${pad('Status', COL.status)}`,
);
console.log(`  ${'─'.repeat(COL.pkg + COL.size + COL.gzip + COL.budget + COL.status + 4)}`);

let failed = false;

for (const budget of config.budgets) {
  const entryPath = resolve(root, budget.entry);

  if (!existsSync(entryPath)) {
    console.log(
      `  ${pad(budget.package, COL.pkg)} ${pad('NOT BUILT', COL.size)} ${pad('-', COL.gzip)} ${pad('-', COL.budget)} ${pad('SKIP', COL.status)}`,
    );
    continue;
  }

  const rawSize = statSync(entryPath).size;
  const gzipSize = getGzipSize(entryPath);
  const maxRaw = parseSize(budget.maxSize);
  const maxGzip = parseSize(budget.maxGzip);

  const rawOver = rawSize > maxRaw;
  const gzipOver = gzipSize > maxGzip;
  const pass = !rawOver && !gzipOver;

  if (!pass && budget.critical) failed = true;

  const statusLabel = pass ? 'PASS' : budget.critical ? 'FAIL' : 'WARN';
  const budgetStr = `${budget.maxSize}/${budget.maxGzip}`;

  console.log(
    `  ${pad(budget.package, COL.pkg)} ${pad(formatSize(rawSize), COL.size)} ${pad(formatSize(gzipSize), COL.gzip)} ${pad(budgetStr, COL.budget)} ${pad(statusLabel, COL.status)}${!pass ? ` ${budget.critical ? '← CRITICAL' : '← over budget'}` : ''}`,
  );
}

console.log('');

if (failed) {
  console.error('  One or more CRITICAL budgets exceeded. Build blocked.\n');
  process.exit(1);
} else {
  console.log('  All critical budgets within limits.\n');
}

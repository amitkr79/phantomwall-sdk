import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

interface PackageJson {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const root = resolve(import.meta.dirname ?? __dirname, '..');

const packages = [
  'packages/client',
  'packages/core',
  'packages/server',
  'packages/watermark',
  'packages/poison',
  'packages/fragments',
];

const ALLOWED_NODE_BUILTINS = new Set([
  'crypto', 'dns', 'net', 'http', 'https', 'tls', 'zlib',
  'stream', 'buffer', 'events', 'url', 'path', 'util', 'os',
  'querystring', 'string_decoder', 'node:crypto', 'node:dns',
  'node:net', 'node:http', 'node:https', 'node:tls', 'node:zlib',
]);

const FORBIDDEN_DEPS = new Set([
  'lodash', 'underscore', 'moment', 'axios', 'request',
  'node-fetch', 'got', 'superagent', 'bluebird', 'rxjs',
  'ramda', 'date-fns', 'dayjs', 'chalk', 'winston', 'pino',
]);

console.log('\n  Phantomwall SDK — Dependency Analysis\n');

let hasIssues = false;

for (const pkgDir of packages) {
  const pkgPath = resolve(root, pkgDir, 'package.json');
  if (!existsSync(pkgPath)) continue;

  const pkg: PackageJson = JSON.parse(readFileSync(pkgPath, 'utf-8'));
  const deps = pkg.dependencies ?? {};
  const peerDeps = pkg.peerDependencies ?? {};
  const depNames = Object.keys(deps);
  const peerDepNames = Object.keys(peerDeps);

  console.log(`  ${pkg.name}`);
  console.log(`  ${'─'.repeat(50)}`);

  // Client must have ZERO runtime deps
  if (pkg.name === '@phantomwall/client' && depNames.length > 0) {
    const internalDeps = depNames.filter(d => d.startsWith('@phantomwall/'));
    const externalDeps = depNames.filter(d => !d.startsWith('@phantomwall/'));
    if (externalDeps.length > 0) {
      console.log(`  FAIL: Client has external runtime dependencies: ${externalDeps.join(', ')}`);
      console.log(`        Client must be self-contained with ZERO external deps.`);
      hasIssues = true;
    } else if (internalDeps.length > 0) {
      console.log(`  OK:   Internal deps only (type imports): ${internalDeps.join(', ')}`);
    }
  }

  // Check for forbidden deps
  for (const dep of depNames) {
    if (FORBIDDEN_DEPS.has(dep)) {
      console.log(`  FAIL: Forbidden dependency "${dep}" — use built-in APIs instead`);
      hasIssues = true;
    }
  }

  // Report
  if (depNames.length === 0) {
    console.log(`  Dependencies: none (zero-dep)`);
  } else {
    console.log(`  Dependencies: ${depNames.join(', ')}`);
  }

  if (peerDepNames.length > 0) {
    console.log(`  Peer deps:    ${peerDepNames.join(', ')}`);
  }

  // Check node_modules size for this package
  const nodeModulesPath = resolve(root, pkgDir, 'node_modules');
  if (existsSync(nodeModulesPath)) {
    console.log(`  Has local node_modules (check for bloat)`);
  }

  console.log('');
}

console.log(`  Policy Checks`);
console.log(`  ${'─'.repeat(50)}`);
console.log(`  Client zero-dep:        ${hasIssues ? 'FAIL' : 'PASS'}`);
console.log(`  No forbidden deps:      ${hasIssues ? 'FAIL' : 'PASS'}`);
console.log(`  Node built-ins only:    Server packages should use only Node.js built-ins`);
console.log(`  Allowed built-ins:      crypto, dns, net, http, https, tls, zlib, stream`);
console.log('');

if (hasIssues) {
  console.error('  Dependency policy violations found.\n');
  process.exit(1);
} else {
  console.log('  All dependency policies satisfied.\n');
}

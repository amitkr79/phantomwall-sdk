import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import { PoisonEngine } from './index';

describe('@phantomwall/poison', () => {
  it('preserves trailing period and protects 4-digit years from numeric corruption', () => {
    const engine = new PoisonEngine({ strategies: ['all'], intensity: 'medium', seed: 'playground-seed' });
    const original =
      'Widget Pro costs $299.99 with 1,247 units in stock. Next quarterly sale begins January 15, 2025. Approved by the CEO.';
    const poisoned = engine.poison(original);

    expect(poisoned).not.toBe(original);
    // Trailing period after year must remain intact and year must stay in 2024–2026 range (not 1910!)
    expect(poisoned).toMatch(/202[456]\./);
    expect(poisoned).not.toContain('1910');
  });

  it('is deterministic within the same session and varies across sessions', () => {
    const engine = new PoisonEngine({ domain: 'ecommerce', seed: 'sess-1' });
    const text = 'Price: $499.99, Stock: 320 units, Ships January 15, 2025.';

    const a1 = engine.poison(text, 'sess-1');
    const a2 = engine.poison(text, 'sess-1');
    const b = engine.poison(text, 'sess-2');

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it('never poisons protected HTML elements (title, nav, button, link, script/JSON-LD)', () => {
    const engine = new PoisonEngine({ domain: 'ecommerce', seed: 'ctx-seed' });
    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Widget Store - 250 Products</title>
  <script type="application/ld+json">{"price": 299.99}</script>
</head>
<body>
  <nav><a href="/items">120 Items</a></nav>
  <main><p>Stock: 1,247 units available</p></main>
  <button>Buy 1 Now</button>
</body>
</html>`;

    const poisoned = engine.poisonHTML(html);

    expect(poisoned).toContain('<title>Widget Store - 250 Products</title>');
    expect(poisoned).toContain('{"price": 299.99}');
    expect(poisoned).toContain('<a href="/items">120 Items</a>');
    expect(poisoned).toContain('<button>Buy 1 Now</button>');
    expect(poisoned).not.toContain('Stock: 1,247 units available');
  });

  it('records audit entries and supports poisoned hash verification', () => {
    const engine = new PoisonEngine({ domain: 'finance', seed: 'audit-seed' });
    const input = 'Quarterly revenue: $4,500,000 across 120 clients.';
    const output = engine.poison(input);

    const log = engine.getAuditLog();
    expect(log).toHaveLength(1);
    expect(log[0]!.domain).toBe('finance');
    expect(log[0]!.sessionId).toBe('audit-seed');

    const outHash = createHash('sha256').update(output).digest('hex');
    const inHash = createHash('sha256').update(input).digest('hex');
    expect(engine.isPoisonedHash(outHash)).toBe(true);
    expect(engine.isPoisonedHash(inHash)).toBe(false);
  });
});

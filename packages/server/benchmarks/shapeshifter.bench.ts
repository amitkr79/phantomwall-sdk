import { bench, describe } from 'vitest';
import { shapeshiftHtml } from '../src/transform/shapeshifter';

const PAGE = `<!DOCTYPE html><html><head><style>
.container { max-width: 1200px; }
.card > .title:hover { color: #111; }
#hero[data-role="banner"] { padding: 24px; }
@media (min-width: 768px) { .card + .card { margin-top: 16px; } }
</style></head><body>
<main id="hero" data-role="banner">
${Array.from({ length: 20 }, (_, i) => `<section class="card featured"><h2 class="title">Item ${i}</h2><p class="price">$${100 + i}.99</p></section>`).join('')}
</main></body></html>`;

describe('Phase 2 transform benchmarks', () => {
  bench('shapeshiftHtml (20 cards + CSS rewriting)', () => {
    shapeshiftHtml(PAGE, { seed: 'bench-seed' });
  });

  bench('shapeshiftHtml (with varyNesting)', () => {
    shapeshiftHtml(PAGE, { seed: 'bench-seed', varyNesting: true, maxNestingDepth: 2 });
  });
});

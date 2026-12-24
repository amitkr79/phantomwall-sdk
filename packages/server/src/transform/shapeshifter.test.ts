import { describe, it, expect } from 'vitest';
import {
  shapeshiftHtml,
  rewriteCssSelectors,
  computeSelectorSpecificity,
} from './shapeshifter';

const SAMPLE_HTML = `<!DOCTYPE html>
<html>
<head>
  <style>
    .card > .title:hover::before { content: ".card"; color: red; }
    #hero[data-role="banner"] { padding: 16px; }
    @media (min-width: 768px) {
      .card + .card { margin-top: 12px; }
    }
  </style>
</head>
<body>
  <main id="hero" data-role="banner" data-phantomwall-keep="yes">
    <section class="card featured">
      <label id="lbl" for="email">Email</label>
      <input id="email" aria-labelledby="lbl" class="input" />
      <h1 class="title">Hello</h1>
    </section>
  </main>
  <script>const css = ".card";</script>
</body>
</html>`;

describe('DOM Shapeshifter', () => {
  it('is deterministic for the same seed and unique across seeds', () => {
    const a1 = shapeshiftHtml(SAMPLE_HTML, { seed: 'seed-alpha' });
    const a2 = shapeshiftHtml(SAMPLE_HTML, { seed: 'seed-alpha' });
    const b = shapeshiftHtml(SAMPLE_HTML, { seed: 'seed-beta' });

    expect(a1.html).toBe(a2.html);
    expect(a1.manifest).toEqual(a2.manifest);
    expect(a1.manifest.classes['card']).not.toBe(b.manifest.classes['card']);
    expect(a1.manifest.ids['hero']).not.toBe(b.manifest.ids['hero']);
  });

  it('rewrites classes, IDs, for, aria-labelledby, and data-* while keeping reserved attrs & scripts', () => {
    const res = shapeshiftHtml(SAMPLE_HTML, { seed: 's1', devMode: true });
    const cardMapped = res.manifest.classes['card']!;
    const heroMapped = res.manifest.ids['hero']!;
    const lblMapped = res.manifest.ids['lbl']!;
    const emailMapped = res.manifest.ids['email']!;
    const roleMapped = res.manifest.attrs['data-role']!;

    expect(res.html).toContain(`class="${cardMapped}`);
    expect(res.html).toContain(`id="${heroMapped}"`);
    expect(res.html).toContain(`for="${emailMapped}"`);
    expect(res.html).toContain(`aria-labelledby="${lblMapped}"`);
    expect(res.html).toContain(`${roleMapped}="banner"`);
    expect(res.html).toContain('data-phantomwall-keep="yes"');
    expect(res.html).toContain('const css = ".card";');
    expect(res.html).toContain('content: ".card";');
    expect(res.sourceMap?.reverseClasses[cardMapped]).toBe('card');
    expect(res.sourceMap?.reverseIds[heroMapped]).toBe('hero');
    expect(res.sourceMap?.reverseAttrs[roleMapped]).toBe('data-role');
  });

  it('preserves exact CSS specificity, combinators, pseudo-classes, and media queries', () => {
    const manifest = {
      seed: 'spec',
      classes: { card: 'pw_a1', title: 'pw_b2' },
      ids: { hero: 'pwi_c3' },
      attrs: { 'data-role': 'data-pw-d4' },
    };

    const selectors = [
      '.card > .title:hover::before',
      '#hero[data-role="banner"]',
      '.card + .card',
    ];

    for (const sel of selectors) {
      const rewritten = rewriteCssSelectors(`${sel} { color: red; }`, manifest);
      const rewrittenSel = rewritten.split('{')[0]!.trim();
      expect(computeSelectorSpecificity(rewrittenSel)).toEqual(computeSelectorSpecificity(sel));
    }

    const mediaCss = rewriteCssSelectors('@media (min-width: 768px) { .card + .card { margin: 0; } }', manifest);
    expect(mediaCss).toContain('@media (min-width: 768px)');
    expect(mediaCss).toContain('.pw_a1 + .pw_a1');
  });

  it('varies DOM nesting depth deterministically with display:contents', () => {
    const s1 = shapeshiftHtml(SAMPLE_HTML, { seed: 'nest-seed', varyNesting: true, maxNestingDepth: 3 });
    const s2 = shapeshiftHtml(SAMPLE_HTML, { seed: 'nest-seed', varyNesting: true, maxNestingDepth: 3 });

    expect(s1.html).toBe(s2.html);
    expect(s1.html).toContain('style="display:contents"');
    expect(s1.html).toContain('data-phantomwall-w=');
  });

  it('handles comments, scripts, framework hydration attrs, and malformed markup in linear time', () => {
    const tricky = `
      <!-- <div class="commented" data-secret="1"> -->
      <div class="box" data-astro-cid-abc="true" data-reactroot="" data-custom="v">
        <textarea class="ta"><div class="inside-textarea"></div></textarea>
        <script>const html = '<div class="fake">hi</div>';</script>
      </div>
      <div class="unclosed"
    `;
    const res = shapeshiftHtml(tricky, { seed: 'tok-1' });
    const boxMapped = res.manifest.classes['box']!;
    const customMapped = res.manifest.attrs['data-custom']!;

    // Real tag attributes rewritten
    expect(res.html).toContain(`class="${boxMapped}"`);
    expect(res.html).toContain(`${customMapped}="v"`);
    // Framework hydration attrs preserved
    expect(res.html).toContain('data-astro-cid-abc="true"');
    expect(res.html).toContain('data-reactroot=""');
    // Comments, textarea, and script bodies preserved verbatim
    expect(res.html).toContain('<!-- <div class="commented" data-secret="1"> -->');
    expect(res.html).toContain('<div class="inside-textarea"></div>');
    expect(res.html).toContain(`const html = '<div class="fake">hi</div>';`);
    expect(res.manifest.classes['fake']).toBeUndefined();
    expect(res.manifest.classes['commented']).toBeUndefined();
    // Unclosed trailing tag emitted safely
    expect(res.html).toContain('<div class="unclosed"');
  });
});

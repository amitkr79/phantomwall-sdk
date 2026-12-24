import { test, expect } from '@playwright/test';

test.describe('Phantomwall client E2E & visual regression', () => {
  test('passes all runtime checks with zero console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/examples/browser-demo.html');

    const results = page.locator('#results');
    await expect(results).toContainText('PASS | Global bundle loaded');
    await expect(results).toContainText('PASS | BehaviorCollector + battery pause');
    await expect(results).toContainText('PASS | Web Worker entropy offload');
    await expect(results).toContainText('PASS | PoiSolver SubtleCrypto + replay block');
    await expect(results).toContainText('PASS | ShapeshifterMapper CSS rewrite');
    await expect(results).toContainText('PASS | FragmentAssembler SubtleCrypto supported');
    await expect(results).toContainText('PASS | CanvasRenderer pixels + ARIA mirror');

    const text = await results.textContent();
    expect(text).not.toContain('FAIL');
    expect(errors).toEqual([]);
  });

  test('renders canvas and ARIA mirror consistently (visual regression)', async ({ page }) => {
    await page.goto('/examples/browser-demo.html');
    const canvas = page.locator('#canvas-root canvas');
    await expect(canvas).toBeVisible();
    await expect(page.locator('#canvas-root [aria-live="polite"]')).toBeAttached();
    await expect(canvas).toHaveScreenshot('canvas-rendered.png', { maxDiffPixelRatio: 0.01 });
  });
});

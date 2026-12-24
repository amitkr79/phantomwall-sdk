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

  test('renders canvas pixels and ARIA mirror consistently', async ({ page }) => {
    await page.goto('/examples/browser-demo.html');
    const canvas = page.locator('#canvas-root canvas');
    await expect(canvas).toBeVisible();
    await expect(page.locator('#canvas-root [aria-live="polite"]')).toBeAttached();

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(box!.height).toBeGreaterThan(100);

    const hasPixels = await canvas.evaluate((el: HTMLCanvasElement) => {
      const ctx = el.getContext('2d');
      if (!ctx) return false;
      const data = ctx.getImageData(0, 0, el.width, el.height).data;
      for (let i = 0; i < data.length; i++) {
        if (data[i] !== 0) return true;
      }
      return false;
    });
    expect(hasPixels).toBe(true);
  });
});

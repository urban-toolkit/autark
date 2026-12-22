import { test, expect } from '@playwright/test';

// Compare pixels in one pinned rendering environment. All engines also check geometry and behavior.
test.skip(
  ({ browserName }) => browserName !== 'chromium' || process.platform !== 'darwin',
  'macOS Chromium pixel reference',
);

for (const fixture of ['compositions', 'fields', 'catalog', 'floating', 'layers', 'feedback']) {
  test('reference rendering of ' + fixture, async ({ page }) => {
    await page.goto('/test/browser/#' + fixture);
    const root = page.locator('#example');
    await expect(root).toHaveAttribute('data-ready', 'true');
    const capture = (name: string) =>
      expect(root).toHaveScreenshot(name + '.png', {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixels: 50,
      });
    if (fixture === 'layers') {
      await page.getByRole('button', { name: 'Inspector', exact: true }).press('Enter');
      await capture('drawer');
      await page.getByRole('button', { name: 'Settings' }).press('Enter');
      await page.getByRole('button', { name: 'Region' }).press('ArrowDown');
    }
    if (fixture === 'catalog') {
      await page.getByRole('button', { name: 'Apply' }).hover();
      await page.getByRole('button', { name: 'Choose' }).press('ArrowDown');
    }
    if (fixture === 'compositions') {
      await root.evaluate((el) => Object.assign(el.style, { position: 'relative', width: '400px', height: '500px' }));
    }
    await capture(fixture);
    if (fixture === 'fields' || fixture === 'floating') {
      await page.setViewportSize({ width: 390, height: 850 });
      await expect.poll(() => page.locator('#example').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(374);
      await capture(fixture + '-narrow');
      if (fixture === 'floating') {
        await page.getByRole('combobox', { name: 'Scenario' }).click();
        await expect(root.locator('option').first()).toBeVisible();
        await capture('floating-picker');
      }
    }
    if (fixture === 'feedback') {
      await page.evaluate(() => (window as any).mounted.spinner.show());
      await capture('loading');
    }
  });
}

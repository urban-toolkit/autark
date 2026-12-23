import { test, expect } from '../test';
import { load, audit } from '../helpers';
import { contracts } from '../../fixtures/contracts';

for (const fixture of new Set(contracts.map((row) => row.fixture))) {
  test(fixture + ' accessibility and responsive bounds', async ({ page }) => {
    await load(page, fixture);
    const expected = contracts.filter((row) => row.fixture === fixture).map((row) => row.name);
    const created = await page.evaluate(() => (window as Window & { created?: string[] }).created);
    expect(created).toEqual(expect.arrayContaining(expected));
    await audit(page);
    await page.setViewportSize({ width: 360, height: 760 });
    await audit(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
}

test('forced colors retain keyboard focus and native switch state', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await load(page, 'fields');
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
  const control = page.getByRole('switch');
  await expect(control).not.toBeChecked();
  await control.press('Space');
  await expect(control).toBeFocused();
  await expect(control).toBeChecked();
  await expect(control).toHaveCSS('appearance', 'auto');
  await expect(control).toHaveCSS('outline-style', 'solid');
});

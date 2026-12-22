import { test, expect } from '@playwright/test';

test('placements are local to the active mode and survive a JSON round trip', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await page.goto('/test/browser/#workspace');
  const body = page.locator('.autk-workspace');
  await expect(body).toHaveAttribute('data-workspace-mode', 'desktop');
  const field = page.getByLabel('Search districts');
  const menu = page.getByLabel('Move Chart');
  await field.fill('Midtown');
  await menu.focus();
  await menu.selectOption('left');
  await expect(menu).toBeFocused();
  await expect(page.locator('[data-workspace-region="left"] input')).toHaveValue('Midtown');
  const saved = await page.evaluate(() => {
    const { layout } = (window as any).mounted;
    layout.regions.right.setSize(340);
    return JSON.stringify(layout.getState());
  });
  await menu.selectOption('background');
  await page.evaluate((raw) => (window as any).mounted.layout.restore(JSON.parse(raw)), saved);
  await expect(menu).toHaveValue('left');
  await expect.poll(() => page.evaluate(() => (window as any).mounted.layout.regions.right.getSize())).toBeCloseTo(340);
  expect(
    await page.evaluate(() => {
      const { layout, map } = (window as any).mounted;
      const before = JSON.stringify(layout.getState());
      const value = layout.getState();
      value.mobile.panels.map = 'inspector';
      try {
        layout.restore(value);
      } catch {
        return before === JSON.stringify(layout.getState()) && map.element.isConnected;
      }
      return false;
    }),
  ).toBe(true);
  await page.setViewportSize({ width: 375, height: 710 });
  await expect(body).toHaveAttribute('data-workspace-mode', 'mobile');
  await page.getByRole('button', { name: 'Expand Inspector' }).click();
  await expect(menu).toHaveValue('inspector');
  const handle = page.getByRole('separator', { name: 'Resize Inspector' });
  await handle.press('ArrowUp');
  const expanded = await page.evaluate(() => JSON.stringify((window as any).mounted.layout.getState()));
  expect(JSON.parse(expanded).mobile.regions.inspector.snap).toBe(0.8);
  await page.setViewportSize({ width: 1240, height: 760 });
  await expect(body).toHaveAttribute('data-workspace-mode', 'desktop');
  await page.setViewportSize({ width: 375, height: 840 });
  await expect(body).toHaveAttribute('data-workspace-mode', 'mobile');
  await expect(menu).toHaveValue('inspector');
  await menu.selectOption('pinned');
  await page.getByRole('button', { name: 'Collapse Inspector' }).click();
  await expect(field).toBeVisible();
  expect(
    await page.evaluate(() => {
      const { input, key, map } = (window as any).mounted;
      const rail = document.querySelector('.autk-grid-rail')!;
      const rect = (el: Element) => el.getBoundingClientRect();
      return (
        input.isConnected &&
        rect(map.element).bottom <= rect(input).top &&
        rect(key.element).bottom <= rect(rail).top &&
        rect(rail).bottom <= innerHeight
      );
    }),
  ).toBe(true);
  await page.setViewportSize({ width: 1240, height: 760 });
  await expect(menu).toHaveValue('left');
  await expect(field).toHaveValue('Midtown');
  await page.evaluate(() => (window as any).mounted.layout.dispose());
  await expect(body).toHaveCount(0);
});

test('an open pinned scale fits above the inspector in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/test/browser/#workspace');
  await page.locator('#example').evaluate((host) => {
    const { ui, mounted } = window as any;
    mounted.layout.dispose();
    host.style.height = '350px';
    const scale = document.createElement('div');
    scale.className = 'autk-panel autk-accordion';
    scale.innerHTML = `<details open><summary>Map legend</summary>
      <div><div class="autk-color-key"><strong>Neighborhoods</strong>
        <div class="autk-color-ramp"></div>
        <div class="autk-color-ticks"><span>0.0762</span><span data-anchor="end" style="left:100%">0.285</span></div>
      </div></div></details>`;
    ui.bindWorkspace(host, {
      panels: {
        map: { content: document.createElement('div'), desktop: 'background' },
        tools: {
          content: ui.bar({ items: [ui.button({ label: 'Color by', onClick() {} }).element] }),
          desktop: 'bottom',
        },
        scale: { content: scale, desktop: 'bottom' },
        chart: { content: document.createElement('div'), desktop: 'right' },
      },
    });
  });
  const pinned = page.locator('[data-workspace-region="pinned"]');
  await expect(pinned).toBeVisible();
  expect(await pinned.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  const summary = await page.locator('summary').boundingBox();
  const scale = await page.locator('.autk-color-ramp').boundingBox();
  expect(scale!.x).toBeGreaterThan(summary!.x + summary!.width);
});

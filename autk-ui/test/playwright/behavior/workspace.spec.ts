import { load } from '../helpers';
import { test, expect } from '../test';

test('the default mobile inspector moves pinned controls and keeps the background fixed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, 'workspace');
  const host = page.locator('#example');
  await host.evaluate((element) => {
    const { ui, mounted } = window as any;
    mounted.layout.dispose();
    const map = document.createElement('button');
    map.textContent = 'Map';
    map.onclick = () => {
      map.dataset.clicked = 'yes';
    };
    const input = document.createElement('input');
    input.placeholder = 'District';
    mounted.layout = ui.bindWorkspace(element, {
      panels: {
        map: { content: map, desktop: 'background' },
        key: { content: ui.button({ label: 'Legend', onClick() {} }), desktop: 'bottom' },
        details: { content: input, desktop: 'right' },
      },
    });
  });
  const map = page.getByRole('button', { name: 'Map' });
  const legend = page.getByRole('button', { name: 'Legend' });
  const field = page.getByPlaceholder('District');
  await expect(host).toHaveAttribute('data-workspace-mode', 'mobile');
  await page.evaluate(() => document.fonts.ready);
  const bounds = await map.boundingBox();
  const collapsed = await legend.boundingBox();
  const toggle = page.getByRole('button', { name: 'Expand Inspector' });
  // The first layout can move the rail under a stationary pointer in WebKit.
  await expect.poll(async () => {
    await toggle.hover();
    return toggle.evaluate(element => element.matches(':hover'));
  }).toBe(true);
  await expect(toggle).toHaveCSS('color', 'rgb(60, 60, 67)');
  await toggle.press('Enter');
  const close = page.getByRole('button', { name: 'Collapse Inspector' });
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-color', 'rgb(103, 103, 108)');
  await field.fill('SoHo');
  const open = await legend.boundingBox();
  expect(open!.y).toBeLessThan(collapsed!.y);
  expect(await map.boundingBox()).toEqual(bounds);
  await page.getByRole('separator', { name: 'Resize Inspector' }).press('ArrowUp');
  const expanded = await legend.boundingBox();
  expect(expanded!.y).toBeLessThan(open!.y);
  expect(expanded!.y + expanded!.height).toBeLessThan((await field.boundingBox())!.y);
  expect(await map.boundingBox()).toEqual(bounds);
  await close.click();
  await map.click({ position: { x: 15, y: 15 } });
  await expect(map).toHaveAttribute('data-clicked', 'yes');
  expect(await map.boundingBox()).toEqual(bounds);
  await page.getByRole('button', { name: 'Expand Inspector' }).click();
  await expect(field).toHaveValue('SoHo');
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(host).toHaveAttribute('data-workspace-mode', 'desktop');
  await expect(host.locator('.autk-workspace-overlays')).toHaveCount(0);
  expect(await host.evaluate((el) => el.style.getPropertyValue('--autk-workspace-inset-bottom'))).toBe('');
});

test('a custom workspace restores its preferred width after reloading on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await load(page, 'workspace');
  const workspace = page.locator('.autk-workspace');
  await expect(workspace).toHaveAttribute('data-workspace-mode', 'desktop');
  const width = () => page.evaluate(() => (window as any).mounted.layout.regions.right.getSize());
  // The desktop marker can precede the first grid measurement in Firefox.
  await expect.poll(width).toBeCloseTo(320);
  await page.evaluate(() => (window as any).mounted.layout.regions.right.setSize(380));
  await expect.poll(width).toBeCloseTo(380);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(workspace).toHaveAttribute('data-workspace-mode', 'mobile');
  await page.reload();
  await expect(workspace).toHaveAttribute('data-workspace-mode', 'mobile');
  await page.setViewportSize({ width: 1240, height: 760 });
  await expect(workspace).toHaveAttribute('data-workspace-mode', 'desktop');
  await expect.poll(width).toBeCloseTo(380);
});

test('placements in a docked workspace are local to the active mode and survive a JSON round trip', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await load(page, 'workspace');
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
  await load(page, 'workspace');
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

test('a fitted inspector follows its contents until resized and restores saved sizes while collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, 'workspace');
  const host = page.locator('#example');
  await host.evaluate(element => {
    const { ui, mounted } = window as any;
    mounted.layout.dispose();
    const panel = document.createElement('div');
    panel.innerHTML = '<div style="height:120px"></div><div hidden style="height:130px"></div>';
    mounted.layout = ui.bindWorkspace(element, {
      panels: {
        map: { content: document.createElement('div'), desktop: 'background' },
        details: { content: panel, desktop: 'right' },
      },
      mobile: { inspector: { behavior: 'overlay', initiallyCollapsed: false } },
    });
  });
  const panel = page.locator('[data-workspace-region=inspector]');
  const height = () => panel.evaluate(el => el.clientHeight);
  const handle = page.getByRole('separator', { name: 'Resize Inspector' });
  await expect.poll(height).toBe(120);
  await panel.evaluate(el => el.lastElementChild!.removeAttribute('hidden'));
  await expect.poll(height).toBe(250);
  await handle.press('ArrowDown');
  expect(await height()).toBe(234);
  await panel.evaluate(el => el.setAttribute('data-autk-view', 'results'));
  await expect.poll(height).toBe(250);
  await handle.press('ArrowUp');
  expect(await height()).toBe(266);
  await panel.evaluate(el => el.removeAttribute('data-autk-view'));
  await expect.poll(height).toBe(234);
  await panel.evaluate(el => el.lastElementChild!.setAttribute('hidden', ''));
  await page.getByRole('button', { name: 'Collapse Inspector' }).click();
  await page.evaluate(() => (window as any).mounted.layout.controller('details').restoreSize(360));
  await page.getByRole('button', { name: 'Expand Inspector' }).click();
  const rail = page.locator('.autk-grid-rail[data-edge=top]');
  await expect.poll(() => rail.evaluate(el => el.clientHeight)).toBe(360);
  await handle.press('Enter');
  await expect.poll(height).toBe(120);
  expect(await page.evaluate(() => (window as any).mounted.layout.getState().mobile.regions.inspector.size)).toBeUndefined();
});

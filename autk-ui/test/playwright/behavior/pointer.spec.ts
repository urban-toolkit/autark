import { load } from '../helpers';
import { expect, test } from '../test';

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'Touch input' : 'Mouse input', () => {
    test.use({ hasTouch });

    test('control sizes follow the primary pointer at narrow and wide widths', async ({ page }) => {
      await load(page, 'fields');
      await page.evaluate(() => {
        const { ui, view } = window as any;
        const onClick = () => {};
        const group = ui.buttonGroup({
          label: 'Actions',
          buttons: [{ label: 'Help', icon: 'help', onClick }, { label: '+', onClick }],
        });
        const select = ui.select(view, 'mode', { label: 'Scenario' });
        document.getElementById('example')!.replaceChildren(group.element, select.element);
      });
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const sizes = await page.evaluate(() => {
          const style = getComputedStyle(document.documentElement);
          return ['sm', 'md', 'lg'].map(key => style.getPropertyValue('--autk-control-' + key).trim());
        });
        expect(sizes).toEqual(hasTouch ? ['44px', '44px', '48px'] : ['28px', '32px', '40px']);
        const height = hasTouch ? '44px' : '32px';
        await expect(page.getByRole('combobox')).toHaveCSS('height', height);
        for (const name of ['Help', '+']) {
          const action = page.getByRole('button', { name, exact: true });
          await expect(action).toHaveCSS('height', height);
          if (hasTouch) expect((await action.boundingBox())!.width).toBeGreaterThanOrEqual(44);
        }
      }
    });
  });
}

test.describe('Compact touch layout', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 800 } });

  test('a centered caption leaves both edge toolbars fully visible', async ({ page }) => {
    await load(page, 'fields');
    await page.evaluate(() => {
      const { ui } = window as any;
      const tools = (label: string) => {
        const button = ui.iconButton({ label, icon: 'help', onClick() {} });
        const bar = ui.toolbar({ label, items: [button] });
        bar.element.classList.add('autk-toolbar-vertical');
        return bar;
      };
      const caption = document.createElement('div');
      caption.style.width = '600px';
      caption.textContent = 'Neighborhoods';
      const layout = ui.floatingLayout({
        compactHeader: 'center',
        regions: { topLeft: tools('Left'), topCenter: caption, topRight: tools('Right') },
      });
      const host = document.getElementById('example')!;
      host.style.cssText = 'width: 320px; height: 240px';
      host.replaceChildren(layout.element);
    });
    const center = (await page.locator('[data-autk-region="topCenter"]').boundingBox())!;
    for (const side of ['Left', 'Right']) {
      const slot = (await page.locator('[data-autk-region="top' + side + '"]').boundingBox())!;
      const button = (await page.getByRole('button', { name: side }).boundingBox())!;
      expect(button.width).toBe(44);
      expect(button.x).toBeGreaterThanOrEqual(slot.x);
      expect(button.x + button.width).toBeLessThanOrEqual(slot.x + slot.width);
      if (side === 'Left') expect(slot.x + slot.width).toBeLessThanOrEqual(center.x);
      else expect(slot.x).toBeGreaterThanOrEqual(center.x + center.width);
    }
  });

  test('collapsed grid tracks use the primary pointer size without a resize', async ({ page, browserName }) => {
    await load(page, 'fields');
    await page.evaluate(() => {
      const { ui } = window as any;
      const host = document.getElementById('example')!;
      const filters = document.createElement('section');
      const map = document.createElement('section');
      host.style.cssText = 'width: 375px; height: 240px';
      host.replaceChildren(filters, map);
      ui.bindGrid(host, {
        areas: ['filters map'],
        columns: ['40%', '1fr'],
        gapPx: 0,
        regions: {
          filters: { content: filters, resizable: true, collapsible: true, initiallyCollapsed: true },
          map,
        },
      });
    });
    const host = page.locator('#example');
    await expect(host).toHaveCSS('grid-template-columns', '48px 327px');

    // Only Chromium can switch the primary pointer in an existing Playwright page.
    if (browserName === 'chromium') {
      const session = await page.context().newCDPSession(page);
      // Let the initial ResizeObserver update finish before switching the input.
      await page.evaluate(() => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }));
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await expect(host).toHaveCSS('grid-template-columns', '40px 335px');
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await expect(host).toHaveCSS('grid-template-columns', '48px 327px');
    }
  });
});

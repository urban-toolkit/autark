import { load } from '../helpers';
import { test, expect } from '../test';

for (const direct of [false, true]) {
  test(
    'a ' + (direct ? 'mounted' : 'slotted') + ' drawer preserves content, focus and space for controls',
    async ({ page }) => {
      await load(page, 'catalog');
      await page.evaluate((direct) => {
        const { ui } = window as any;
        const inspector = ui.drawer({ title: 'Filters', open: true, adaptive: true, resizable: true });
        const field = document.createElement('input');
        field.setAttribute('aria-label', 'Filter text');
        inspector.body.append(field);
        const legend = document.createElement('div');
        legend.style.cssText = 'width:180px;height:136px';
        legend.id = 'legend';
        const layout = ui.floatingLayout({
          compactHeader: true,
          regions: {
            topLeft: ui.bar({ brand: { title: 'Site' } }),
            topCenter: ui.button({ label: 'Start', onClick: () => {} }),
            bottomRight: legend,
            bottomCenter: ui.button({ label: 'Display', onClick: () => {} }),
          },
        });
        if (direct) {
          layout.slots.right.remove();
          inspector.element.dataset.autkRegion = 'right';
          layout.element.append(inspector.element);
        } else layout.slots.right.append(inspector.element);
        layout.element.style.cssText = 'height:720px;width:920px';
        document.querySelector('#example')!.replaceChildren(layout.element);
        (window as any).original = field;
      }, direct);
      const host = page.locator('.autk-floating-layout');
      const handle = page.getByRole('separator', { name: 'Resize Filters' });
      const panel = page.locator('.autk-drawer');
      const input = page.getByRole('textbox', { name: 'Filter text' });
      await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
      await handle.press('ArrowLeft');
      await expect.poll(async () => (await panel.boundingBox())!.width).toBe(376);
      await input.fill('Trees');
      await host.evaluate((el) => (el.style.width = '370px'));
      await expect(handle).toHaveAttribute('aria-orientation', 'horizontal');
      await expect(input).toBeFocused();
      const height = async () => Math.round((await panel.boundingBox())!.height);
      await expect.poll(height).toBe(324);
      await handle.press('Home');
      await expect.poll(height).toBe(158);
      const point = (await handle.boundingBox())!;
      await page.mouse.move(point.x + 24, point.y + 12);
      await page.mouse.down();
      await page.mouse.move(point.x + 24, point.y - 155, { steps: 5 });
      await page.mouse.up();
      await expect.poll(height).toBe(324);
      await handle.press('End');
      const key = (await page.locator('#legend').boundingBox())!;
      const box = (await panel.boundingBox())!;
      expect(box.y).toBeGreaterThan(key.y + key.height);
      expect(box.y + box.height).toBeLessThanOrEqual((await host.boundingBox())!.y + 720);
      await host.evaluate((el) => (el.style.width = '920px'));
      await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
      await expect(input).toHaveValue('Trees');
      expect(await input.evaluate((el) => el === (window as any).original)).toBe(true);
      expect((await panel.boundingBox())!.width).toBe(376);
    },
  );
}

test('adaptive selection preserves the model, disabled choices and focus', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui, view } = window as any;
    const host = document.querySelector<HTMLElement>('#example')!;
    const group = ui.segmented(view, 'mode', {
      label: 'Scenario',
      text: String,
      adaptive: true,
      disabled: (v: string) => v === 'Existing' && view.value.mode === 'Proposed',
    });
    host.style.width = '600px';
    host.replaceChildren(group.element);
    (window as any).group = group;
  });
  const host = page.locator('#example');
  await page.getByRole('button', { name: 'Existing' }).focus();
  await host.evaluate((el) => (el.style.width = '300px'));
  const select = page.getByRole('combobox', { name: 'Scenario' });
  await expect(select).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  const bounds = await select.boundingBox();
  await select.selectOption({ label: 'Proposed' });
  await expect.poll(() => select.boundingBox()).toEqual(bounds);
  await expect(select.getByText('Existing')).toBeDisabled();
  await host.evaluate((el) => (el.style.width = '600px'));
  await expect(page.getByRole('button', { name: 'Proposed' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Proposed' })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => (window as any).group.dispose());
  await expect(page.locator('select')).toHaveCount(0);
});

test('toolbar overflow respects priority, Escape, identity and cleanup', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const host = document.querySelector<HTMLElement>('#example')!;
    const items = ['First', 'Second', 'Third'].map((label) => {
      const control = ui.button({ label, onClick: () => {} });
      control.element.style.width = '100px';
      return { control, priority: label === 'Second' ? 2 : 0 };
    });
    const tools = ui.toolbar({ items, label: 'Actions', overflow: 'auto' });
    host.style.width = '500px';
    host.replaceChildren(tools.element);
    Object.assign(window, { tools, original: items[0].control.element });
  });
  const host = page.locator('#example');
  const more = page.getByRole('button', { name: 'More options' });
  const first = page.getByRole('button', { name: 'First' });
  await first.focus();
  await host.evaluate((el) => (el.style.width = '210px'));
  await expect(more).toBeFocused();
  await expect(page.getByRole('button', { name: 'Second' })).toBeVisible();
  await more.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'More options' });
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await more.click();
  await first.focus();
  await host.evaluate((el) => (el.style.width = '500px'));
  await expect(more).toBeHidden();
  await expect(first).toBeFocused();
  expect(await first.evaluate((el) => el === (window as any).original)).toBe(true);
  await host.evaluate((el) => (el.style.width = '210px'));
  await expect(more).toBeVisible();
  await page.evaluate(() => (window as any).tools.dispose());
  await expect(page.locator('#example button')).toHaveText(['First', 'Second', 'Third']);
});

test('wrapped controls keep their height above tall content in a scrolling panel', async ({ page }) => {
  await load(page, 'catalog');
  const bounds = await page.evaluate(() => {
    const { ui } = window as any;
    const panel = ui.panel({ maxHeight: 160 });
    panel.element.style.width = '200px';
    const reset = ui.button({ label: 'Reset filters', onClick: () => {} });
    const compare = ui.button({ label: 'Compare selection', onClick: () => {} });
    const chart = document.createElement('div');
    chart.style.minHeight = '500px';
    panel.body.append(ui.row([reset, compare]).element, chart);
    document.querySelector('#example')!.replaceChildren(panel.element);
    return {
      scrolls: panel.body.scrollHeight > panel.body.clientHeight,
      reset: reset.element.getBoundingClientRect(),
      compare: compare.element.getBoundingClientRect(),
      chart: chart.getBoundingClientRect(),
    };
  });
  expect(bounds.scrolls).toBe(true);
  expect(bounds.compare.top).toBeGreaterThan(bounds.reset.bottom);
  expect(bounds.chart.top).toBeGreaterThanOrEqual(bounds.compare.bottom);
});

test('short inspector tabs scroll without compressing fields and actions', async ({ page }) => {
  await load(page, 'catalog');
  const layout = await page.evaluate(() => {
    const { ui, view } = window as any;
    const drawer = ui.drawer({ title: 'Settings', open: true });
    const tabs = ui.tabs(view, 'mode', { label: 'Scenario', text: (value: string) => value });
    const panel = tabs.panels.Existing;
    const fields = ['First name', 'Last name', 'District'].map(label =>
      ui.field({ label, input: document.createElement('input') }).element,
    );
    const save = ui.button({ label: 'Save', onClick: () => {} }).element;
    panel.append(ui.stack([...fields, ui.row([save])]).element);
    drawer.body.append(tabs.element);
    document.querySelector('#example')!.replaceChildren(drawer.element);
    const heights = () => [...fields, save].map(el => el.offsetHeight);
    const natural = heights();
    panel.style.maxHeight = '120px';
    const constrained = heights();
    panel.scrollTop = panel.scrollHeight;
    return {
      natural, constrained, scroll: panel.scrollTop,
      lastField: fields[2].getBoundingClientRect(), save: save.getBoundingClientRect(),
      panel: panel.getBoundingClientRect(),
    };
  });
  expect(layout.constrained).toEqual(layout.natural);
  expect(layout.scroll).toBeGreaterThan(0);
  expect(layout.save.top).toBeGreaterThan(layout.lastField.bottom);
  expect(layout.save.bottom).toBeLessThanOrEqual(layout.panel.bottom);
});

test('panel titles and toolbars wrap within their own host', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const host = document.querySelector<HTMLElement>('#example')!;
    const toolbar = ui.toolbar({
      label: 'Views',
      items: [ui.button({ label: 'Compare districts', onClick: () => {} })],
    });
    const panel = ui.panel({ title: 'Neighborhood statistics', toolbar: toolbar.element });
    panel.body.textContent = 'Selected district';
    host.style.width = '620px';
    host.replaceChildren(panel.element);
  });
  const host = page.locator('#example');
  const title = page.getByRole('heading', { name: 'Neighborhood statistics' });
  const button = page.getByRole('button', { name: 'Compare districts' });
  await button.focus();
  expect((await button.boundingBox())!.x).toBeGreaterThan(
    (await title.boundingBox())!.x + (await title.boundingBox())!.width,
  );
  await host.evaluate((el) => (el.style.width = '240px'));
  expect((await button.boundingBox())!.y).toBeGreaterThan(
    (await title.boundingBox())!.y + (await title.boundingBox())!.height,
  );
  expect(await host.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(button).toBeFocused();
});

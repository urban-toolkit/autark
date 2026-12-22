import { expect, test, type Page } from '@playwright/test';

async function load(page: Page, name: string) {
  await page.goto('/test/browser/#' + name);
  await expect(page.locator('#example')).toHaveAttribute('data-ready', 'true');
}

test('floating regions negotiate space with a growing legend in an embedded host', async ({ page }) => {
  await load(page, 'floating');
  // The stage has ample space. A one-line inspector should stay compact.
  await expect(page.locator('.autk-drawer')).toHaveAttribute('data-fit-content', '');
  expect(await page.locator('.autk-drawer').evaluate(el => el.clientHeight)).toBeLessThan(150);
  for (const [width, height] of [
    [1070, 700],
    [790, 500],
    [360, 640],
    [568, 320],
  ]) {
    for (const legendHeight of [30, 115]) {
      const report = await page.evaluate(
        ([width, height, legendHeight]) => {
          const { layout, legend } = (window as any).mounted;
          const host = layout.element as HTMLElement;
          host.style.width = width + 'px';
          host.style.height = height + 'px';
          legend.element.style.height = legendHeight + 'px';
          const box = host.getBoundingClientRect();
          const stage = layout.stage.getBoundingClientRect();
          const items = Array.from(host.querySelectorAll<HTMLElement>('[data-autk-region]'))
            .map((el) => ({ name: el.dataset.autkRegion, box: el.getBoundingClientRect() }))
            .filter((item) => item.box.width && item.box.height);
          const issues: string[] = [];
          const drawer = host.querySelector('.autk-drawer')!.getBoundingClientRect();
          if (drawer.width < 150 || drawer.height < 90) issues.push('collapsed drawer');
          for (const [index, { name, box: r }] of items.entries()) {
            if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom)
              issues.push('overflow ' + name);
            for (const other of items.slice(index + 1)) {
              const b = other.box;
              if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
                issues.push(name + ' overlaps ' + other.name);
            }
          }
          return { issues, stage: [stage.width, stage.height], count: items.length };
        },
        [width, height, legendHeight],
      );
      expect(report).toEqual({ issues: [], stage: [width, height], count: 6 });
    }
  }
  const side = page.locator('[data-autk-region="right"]');
  await page.evaluate(() => (window as any).mounted.inspector.setOpen(false));
  await expect(side).toBeHidden();
  await page.evaluate(() => (window as any).mounted.inspector.setOpen(true));
  await expect(side).toBeVisible();
});

test('grid variants reuse focused children, reclaim omitted areas and release the observer', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const workspace = document.getElementById('example')!;
    const field = document.createElement('input');
    field.id = 'kept';
    const other = document.createElement('div');
    other.id = 'optional';
    const grid = ui.gridLayout({
      areas: ['edit aside'],
      columns: ['1fr', '1fr'],
      responsive: [
        { below: 600, areas: ['edit'] },
        { heightBelow: 250, areas: ['aside edit'] },
      ],
    });
    grid.slots.edit.append(field);
    grid.slots.aside.append(other);
    workspace.replaceChildren(grid.element);
    grid.element.style.cssText += ';height:400px;width:800px';
    field.focus();
    (window as any).grid = grid;
  });
  const grid = page.locator('.autk-grid-layout');
  const field = page.locator('#kept');
  await expect(grid).toHaveAttribute('data-autk-grid-variant', 'default');
  await grid.evaluate((el) => (el.style.width = '450px'));
  await expect(page.locator('[data-slot="aside"]')).toBeHidden();
  await expect(field).toBeFocused();
  await grid.evaluate((el) => {
    el.style.width = '800px';
    el.style.height = '220px';
  });
  await expect(page.locator('[data-slot="aside"]')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector('#optional')!.getBoundingClientRect().x <
          document.querySelector('#kept')!.getBoundingClientRect().x,
      ),
    )
    .toBe(true);
  await page.evaluate(() => (window as any).grid.dispose());
  await expect(grid).toHaveCount(0);
});

test('custom bindings restore previous styles and do not change content after disposal', async ({ page }) => {
  await load(page, 'fields');
  const result = await page.evaluate(async () => {
    const { ui } = window as any;
    const host = document.getElementById('example')!;
    host.style.display = 'flex';
    host.style.gap = '5px 7px';
    const a = document.createElement('button');
    a.style.columnGap = 'var(--autk-layout-gap, 12px)';
    const b = document.createElement('button');
    host.replaceChildren(a, b);
    const nestedGap = getComputedStyle(a).columnGap;
    const unbind = ui.bindGrid(host, {
      regions: { a, b },
      areas: ['a b'],
      gapPx: 0,
      responsive: [{ below: 700, areas: ['a'] }],
    });
    const display = getComputedStyle(host).display;
    const localGap = getComputedStyle(host).columnGap === '0px' && getComputedStyle(a).columnGap === nestedGap;
    unbind();
    host.style.width = '350px';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return [display, localGap, host.style.gap, host.style.display, a.style.gridArea, b.hidden, b.hasAttribute('data-autk-omitted')];
  });
  expect(result).toEqual(['grid', true, '5px 7px', 'flex', '', false, false]);
});

test('top layer avoids clipping, flips at the bottom and dismisses on outside interaction', async ({ page }) => {
  await load(page, 'layers');
  const trigger = page.getByRole('button', { name: 'Details' });
  await trigger.evaluate((el) => {
    el.style.cssText = 'position:fixed;bottom:0;right:0';
    el.parentElement!.style.height = '30px';
  });
  await trigger.press('Enter');
  const popup = page.getByRole('dialog');
  const box = await popup.boundingBox();
  const anchor = await trigger.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(anchor!.y);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByRole('heading', { level: 1 }).click();
  await expect(popup).toBeHidden();
});

test('forced colors retain keyboard focus and native switch state', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Reference forced colors emulation');
  await page.emulateMedia({ forcedColors: 'active' });
  await load(page, 'fields');
  const control = page.getByRole('switch');
  await control.press('Space');
  await expect(control).toBeChecked();
  await expect(control).toHaveCSS('appearance', 'auto');
  await expect(control).toHaveCSS('outline-style', 'solid');
});

test('a grid region resizes, collapses and switches axes without replacing either view', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const field = document.createElement('input');
    field.setAttribute('aria-label', 'Filter');
    const header = document.createElement('header');
    header.textContent = 'Districts';
    const grid = ui.gridLayout({
      regions: {
        header,
        map: document.createElement('div'),
        details: { content: field, label: 'Details', resizable: true, collapsible: true, minSize: 120, maxSize: 480 },
      },
      areas: ['header header', 'map details'],
      columns: ['1fr', '300px'],
      rows: ['48px', '1fr'],
      responsive: [
        { below: 300, areas: ['header', 'map'], rows: ['48px', '1fr'] },
        {
          below: 600,
          areas: ['header', 'map', 'details'],
          rows: ['48px', '3fr', '2fr'],
          snapPoints: { details: [0.4, 0.8] },
        },
      ],
    });
    grid.element.style.cssText += ';height:600px;width:900px';
    document.querySelector('#example')!.replaceChildren(grid.element);
    (window as any).originalField = field;
  });
  const host = page.locator('.autk-grid-layout');
  const bar = page.getByRole('separator', { name: 'Resize Details' });
  const toggle = page.getByRole('button', { name: /Details/ });
  const field = page.getByLabel('Filter');
  const map = page.locator('[data-slot="map"]');
  const details = page.locator('[data-slot="details"]');
  const width = async () => (await map.boundingBox())!.width;
  await expect(bar).toHaveAttribute('aria-orientation', 'vertical');
  await expect(bar).toHaveAttribute('aria-valuenow', '300');
  const initial = await width();
  await field.fill('park');
  await bar.press('ArrowLeft');
  expect(await width()).toBe(initial - 16);
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 50, box.y);
  await page.mouse.up();
  await expect(bar).toHaveAttribute('aria-valuenow', '366');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(field).toBeHidden();
  expect(await width()).toBeGreaterThan(initial);
  await toggle.press('Enter');
  await expect(bar).toHaveAttribute('aria-valuenow', '366');
  await field.focus();
  await host.evaluate((el) => (el.style.width = '420px'));
  await expect(bar).toHaveAttribute('aria-orientation', 'horizontal');
  await expect(field).toBeFocused();
  const short = (await details.boundingBox())!.height;
  await bar.press('ArrowUp');
  expect((await details.boundingBox())!.height).toBeGreaterThan(short + 100);
  const chart = (await map.boundingBox())!;
  expect(chart.y + chart.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
  expect((await bar.boundingBox())!.y + (await bar.boundingBox())!.height).toBeLessThanOrEqual(
    (await details.boundingBox())!.y,
  );
  const tall = (await details.boundingBox())!.height;
  await host.evaluate((el) => (el.style.height = '500px'));
  // A snapped region follows 80% of the change in available space.
  await expect.poll(async () => (await details.boundingBox())!.height).toBeCloseTo(tall - 80, 0);
  await host.evaluate((el) => (el.style.height = '600px'));
  await expect.poll(async () => (await details.boundingBox())!.height).toBeCloseTo(tall, 0);
  await bar.press('ArrowDown');
  expect((await details.boundingBox())!.height).toBeCloseTo(short, 0);
  await toggle.click();
  await expect(toggle).toHaveText('Details');
  await expect(details).toBeHidden();
  await toggle.click();
  await host.evaluate((el) => (el.style.width = '280px'));
  await expect(toggle).toBeHidden();
  await expect(details).toBeHidden();
  await host.evaluate((el) => (el.style.width = '900px'));
  await expect(bar).toHaveAttribute('aria-valuenow', '366');
  await expect(field).toHaveValue('park');
  expect(await field.evaluate((el) => el === (window as any).originalField)).toBe(true);
});

test('binding a grid respects size bounds, restores defaults and cleans up existing markup', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const host = document.getElementById('example')!;
    const first = document.createElement('article');
    const second = document.createElement('article');
    host.replaceChildren(first, second);
    host.style.cssText = 'width:800px;height:360px;display:flex';
    first.textContent = 'Filters';
    first.style.gridArea = 'original';
    const { ui } = window as any;
    (window as any).release = ui.bindGrid(host, {
      areas: ['filters map'],
      regions: {
        filters: { content: first, resizable: true, collapsible: true, minSize: 150, maxSize: 450 },
        map: second,
      },
      columns: ['40%', '1fr'],
      gapPx: 0,
    });
  });
  const host = page.locator('#example');
  const bar = host.getByRole('separator', { name: 'Resize filters' });
  const toggle = host.getByRole('button');
  await expect(bar).toHaveAttribute('aria-valuenow', '320');
  await toggle.click();
  await toggle.click();
  await expect(bar).toHaveAttribute('aria-valuenow', '320');
  await bar.press('Home');
  await expect(bar).toHaveAttribute('aria-valuenow', '150');
  await bar.press('ArrowRight');
  await expect(bar).toHaveAttribute('aria-valuenow', '166');
  await bar.press('End');
  await expect(bar).toHaveAttribute('aria-valuenow', '450');
  await host.evaluate((el) => (el.style.width = '300px'));
  await expect.poll(() => host.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await host.evaluate((el) => (el.style.width = '800px'));
  await expect(bar).toHaveAttribute('aria-valuenow', '450');
  await toggle.click();
  await page.evaluate(() => (window as any).release());
  await expect(host.locator('article').first()).toBeVisible();
  expect(
    await host.evaluate((el) => [
      el.children.length,
      el.style.display,
      el.firstElementChild!.id,
      (el.firstElementChild as HTMLElement).style.gridArea,
      el.style.getPropertyValue('--autk-region-filters'),
      el.querySelector('[data-autk-grid-edge]'),
    ]),
  ).toEqual([2, 'flex', '', 'original', '', null]);
});

test('independent grid controls share the flexible center without covering it', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const grid = ui.gridLayout({
      areas: ['filters view details'],
      columns: ['160px', '1fr', '240px'],
      regions: {
        filters: { content: document.createElement('div'), collapsible: true },
        view: document.createElement('div'),
        details: { content: document.createElement('div'), resizable: true },
      },
    });
    grid.element.style.cssText += ';height:360px;width:780px';
    document.querySelector('#example')!.replaceChildren(grid.element);
  });
  const map = page.locator('[data-slot="view"]');
  const before = (await map.boundingBox())!;
  const toggle = page.getByRole('button', { name: 'Collapse filters' });
  const handle = page.getByRole('separator', { name: 'Resize details' });
  await toggle.click();
  const after = (await map.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width);
  expect(after.x + after.width).toBe(before.x + before.width);
  await handle.press('ArrowLeft');
  expect((await map.boundingBox())!.width).toBe(after.width - 16);
  await page.getByRole('button', { name: 'Expand filters' }).click();
  expect((await map.boundingBox())!.width).toBe(before.width - 16);
  expect((await handle.boundingBox())!.x).toBeGreaterThan(before.x + before.width - 16);
});

test('a titled region coordinates its limits, controls, focus and per-template preferences', async ({ page }) => {
  await load(page, 'catalog');
  await page.evaluate(() => {
    const { ui } = window as any;
    const events: (number | boolean)[] = [];
    const field = document.createElement('input');
    field.setAttribute('aria-label', 'Query');
    const header = ui.bar({ brand: { title: 'District trends' } });
    const grid = ui.gridLayout({
      gapPx: 0,
      areas: ['header header', 'map details'],
      columns: ['1fr', '320px'],
      rows: ['auto', '1fr'],
      regions: {
        header,
        map: { content: document.createElement('div'), minSize: 350, maxSize: 600 },
        details: {
          content: field,
          title: 'Inspector',
          resizable: true,
          collapsible: true,
          minSize: 200,
          onCollapsedChange: (closed: boolean) => events.push(closed),
          onSizeChange: (size: number) => events.push(size),
        },
      },
      responsive: [
        {
          below: 500,
          areas: ['header', 'map', 'details'],
          rows: ['auto', '1fr', '1fr'],
          regions: {
            map: { minSize: 120 },
            details: { initiallyCollapsed: true, minSize: 100, snapPoints: [0.5, 0.75] },
          },
        },
      ],
    });
    grid.element.style.cssText += ';width:900px;height:640px;padding:0';
    document.querySelector('#example')!.replaceChildren(grid.element);
    Object.assign(window, { workspace: grid, events });
  });
  const host = page.locator('.autk-grid-layout');
  const map = page.locator('[data-slot="map"]');
  const details = page.locator('[data-slot="details"]');
  const heading = page.getByRole('heading', { name: 'Inspector' });
  const handle = page.getByRole('separator', { name: 'Resize Inspector' });
  const field = page.getByLabel('Query');
  const width = async () => (await map.boundingBox())!.width;
  const control = (action: string, value?: number) =>
    page.evaluate(([action, value]) => (window as any).workspace.regions.details[action!](value), [
      action,
      value,
    ] as const);
  await expect(handle).toHaveAttribute('aria-valuenow', '320');
  expect((await page.locator('.autk-bar').boundingBox())!.width).toBe(900);
  expect((await heading.boundingBox())!.y + (await heading.boundingBox())!.height).toBeLessThan(
    (await details.boundingBox())!.y,
  );
  await control('setSize', 900);
  expect(await width()).toBe(350);
  await control('setSize', 80);
  expect(await width()).toBe(600);
  await field.fill('Trees');
  await control('collapse');
  await control('collapse');
  await expect(page.getByRole('button', { name: 'Expand Inspector' })).toBeFocused();
  await expect(field).toBeHidden();
  await control('toggle');
  expect(await page.evaluate(() => (window as any).events)).toEqual([550, 300, true, false]);
  await host.evaluate((el) => (el.style.width = '520px'));
  await expect.poll(width).toBe(350);
  await expect(handle).toHaveAttribute('aria-valuenow', '170');
  await host.evaluate((el) => (el.style.width = '380px'));
  await expect(page.getByRole('button', { name: 'Expand Inspector' })).toBeVisible();
  expect((await page.locator('.autk-bar').boundingBox())!.width).toBe(380);
  const collapsed = (await page.getByRole('button', { name: 'Expand Inspector' }).boundingBox())!;
  const frame = (await host.boundingBox())!;
  expect(collapsed.y + collapsed.height).toBeLessThanOrEqual(frame.y + frame.height);
  await control('expand');
  await expect(field).toHaveValue('Trees');
  await expect(handle).toHaveAttribute('aria-orientation', 'horizontal');
  const before = await control('getSize');
  await handle.press('ArrowUp');
  expect(await control('getSize')).toBeCloseTo(before * 1.5, 0);
  await handle.press('Enter');
  expect(await control('getSize')).toBeCloseTo(before, 0);
  await handle.press('Enter');
  const title = (await heading.boundingBox())!;
  const grip = (await handle.boundingBox())!;
  expect(grip.y + grip.height).toBeLessThanOrEqual(title.y);
  expect(title.y + title.height).toBeLessThanOrEqual((await details.boundingBox())!.y);
  await host.evaluate((el) => (el.style.width = '900px'));
  await expect(handle).toHaveAttribute('aria-valuenow', '300');
  await host.evaluate((el) => (el.style.width = '380px'));
  await expect(handle).toHaveAttribute('aria-orientation', 'horizontal');
  expect(await control('getSize')).toBeCloseTo(before * 1.5, 0);
  await page.evaluate(() => (window as any).workspace.dispose());
  await control('expand');
  expect(await control('getSize')).toBe(0);
});
